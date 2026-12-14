/* eslint-disable no-alert, no-console */
const {Logger} = require('@hmcts/nodejs-logging');
const fetch = require('node-fetch');

// eslint-disable max-len

const stringUtil = require('./string_utils.js');
const numUtil = require('./number_utils');
const testConfig = require('../tests/config/CCPBConfig.js');
const authCache = require('./local_auth_cache');
const faker = require("faker");

const logger = Logger.getLogger('helpers/utils.js');

const paymentBaseUrl = testConfig.TestPaymentApiUrl;
const refundsApiUrl = testConfig.TestRefundsApiUrl;
const bulkScanApiUrl = testConfig.TestBulkScanApiUrl;
const feesRegisterApiUrl = testConfig.TestFeesRegisterApiUrl;
const idamApiUrl = testConfig.TestIdamApiUrl;
const rpeServiceAuthApiUrl = testConfig.TestS2SRpeServiceAuthApiUrl;
const ccdDataStoreApiUrl = testConfig.TestCcdDataStoreApiUrl;
const s2sAuthPath = '/testing-support/lease';

const MAX_NOTIFY_PAGES = 3;  //max notify results pages to search
const MAX_RETRIES = 5;  //max retries on each notify results page
const DEFAULT_API_POLL_TIMEOUT_MS = 60000;
const DEFAULT_API_POLL_INTERVAL_MS = 2000;
const DEFAULT_REQUEST_ATTEMPTS = 5;
const DEFAULT_REQUEST_RETRY_INTERVAL_MS = 5000;

let notifyClient;

const NotifyClient = require('notifications-node-client').NotifyClient;
if (testConfig.NotifyEmailApiKey) {
  notifyClient = new NotifyClient(testConfig.NotifyEmailApiKey);
  console.log("Notify API starts with " + testConfig.NotifyEmailApiKey.substring(1, 25));
} else {
  console.log("Notify client API key is not defined");
}

// This function is used to create a detailed error message when a fetch request fails,
// including the response status, status text, URL, and response body text.
// It then throws this error to be handled by the calling code.
async function createAndThrowFetchError(resp, url) {
  try {
    const respProps = {
      status: resp.status,
      statusText: resp.statusText,
      url: resp.url,
    };
    var error = new Error(`Fetch failed ${resp.status} : ${resp.statusText} : ${resp.url}`);
    console.error('Fetch failed response properties:', JSON.stringify(respProps, null, 2));
  } catch (e) {
    console.error('Error reading properties from response:', e && e.toString ? e.toString() : e);
    error = new Error(`Fetch failed ${resp} : ${url}`);
  }
  throw error;
}

async function makeRequest(url, method = 'GET', headers = {}, body = null) {
  return makeRequestWithRetry(() => fetch(url, {
    method,
    headers,
    body
  }), {method, url});
}

// Shared environments regularly answer 502/503/504 or drop the connection while a
// service is still starting up. A single transient blip used to abort BeforeSuite,
// which CodeceptJS never retries, so one 504 cost the whole feature file.
function isRetryableRequestFailure(resp) {
  return resp && resp.status >= 500;
}

// Only transport level problems (DNS, connection reset, timeouts) are retried here.
// An HTTP status error has already been decided by the response handler above.
function isRetryableRequestError(error) {
  if (!error) {
    return false;
  }

  return !/^Fetch failed \d{3}/.test(error.message || '');
}

async function makeRequestWithRetry(requestFn, {method = 'GET', url = '', attempts = DEFAULT_REQUEST_ATTEMPTS, intervalMs = DEFAULT_REQUEST_RETRY_INTERVAL_MS, sleepFn = sleep} = {}) {
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const resp = await requestFn();

      if (resp.ok || !isRetryableRequestFailure(resp)) {
        if (!resp.ok) {
          await createAndThrowFetchError(resp, url);
        }
        return resp;
      }

      lastError = new Error(`Fetch failed ${resp.status} : ${resp.statusText} : ${resp.url || url}`);
      console.error(`Fetch attempt ${attempt} of ${attempts} got ${resp.status} ${resp.statusText} for ${method} ${url}`);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryableRequestError(error)) {
        throw error;
      }
      console.error(`Fetch attempt ${attempt} of ${attempts} failed for ${method} ${url}: ${error.message}`);
    }

    if (attempt < attempts) {
      await sleepFn(intervalMs * attempt);
    }
  }

  throw lastError;
}

async function getEmailFromNotifyWithMaxRetries(searchEmail) {
  let emailResponse = await getEmailFromNotify(searchEmail);
  let i = 1;
  while (i < MAX_RETRIES && !emailResponse) {
    console.log(`Retrying email in notify for ${i} time`);
    await sleep(1000);
    emailResponse = await getEmailFromNotify(searchEmail);
    i++;
  }
  if (!emailResponse) {
    throw new Error('Email not found in Notify for ' + searchEmail);
  }
  return emailResponse;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function pollUntil(description, check, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_API_POLL_TIMEOUT_MS;
  const intervalMs = options.intervalMs || DEFAULT_API_POLL_INTERVAL_MS;
  const sleepFn = options.sleepFn || sleep;
  const nowFn = options.nowFn || Date.now;
  const startedAt = nowFn();
  let attempt = 0;
  let lastValue;

  while (nowFn() - startedAt <= timeoutMs) {
    attempt++;
    lastValue = await check(attempt);

    if (lastValue) {
      return lastValue;
    }

    if (nowFn() - startedAt >= timeoutMs) {
      break;
    }

    await sleepFn(intervalMs);
  }

  const lastValueSummary = lastValue === undefined ? 'undefined' : JSON.stringify(lastValue);
  throw new Error(`Timed out waiting for ${description} after ${timeoutMs}ms. Last value: ${lastValueSummary}`);
}

async function getEmailFromNotify(searchEmail) {
  let notificationsResponse = await notifyClient.getNotifications("email", null);
  let currentPayload = notificationsResponse && (notificationsResponse.data || notificationsResponse.body || notificationsResponse);
  let emailResponse = searchForEmailInNotifyResults(currentPayload.notifications || [], searchEmail);
  let i = 1;
  while (i < MAX_NOTIFY_PAGES && !emailResponse && currentPayload.links && currentPayload.links.next) {
    console.log("Searching notify emails, next page " + currentPayload.links.next);
    let nextPageLink = currentPayload.links.next;
    let nextPageLinkUrl = new URL(nextPageLink);
    let olderThanId = nextPageLinkUrl.searchParams.get("older_than");
    notificationsResponse = await notifyClient.getNotifications("email", null, null, olderThanId);
    currentPayload = notificationsResponse && (notificationsResponse.data || notificationsResponse.body || notificationsResponse);
    emailResponse = searchForEmailInNotifyResults(currentPayload.notifications || [], searchEmail);
    i++;
  }
  return emailResponse;
}

function searchForEmailInNotifyResults(notifications, searchEmail) {
  const result = notifications.find(currentItem => {
    // NOTE: NEVER LOG EMAIL ADDRESS FROM THE PRODUCTION QUEUE
    if (currentItem.email_address === searchEmail) {
      return true;
    }
    return false;
  });
  return result;
}

async function requestIDAMToken(username, password, idamClientID, idamClientSecret, redirectUri, userLabel) {
  const scope = 'openid profile roles';
  const grantType = 'password';

  const idamTokenPath = '/o/token';
  const url = `${idamApiUrl}${idamTokenPath}`;
  const headers = {'Content-Type': 'application/x-www-form-urlencoded'};
  const body = `grant_type=${grantType}&client_id=${idamClientID}&client_secret=${idamClientSecret}&redirect_uri=${redirectUri}&username=${username}&password=${password}&scope=${scope}`;
  let resp;
  try {
    resp = await makeRequest(url, 'POST', headers, body);
  } catch (error) {
    const message = `IDAM token request failed (${userLabel}: ${username}, clientId: ${idamClientID}, redirectUri: ${redirectUri})`;
    logAndThrowError(error, message);
  }

  const idamJson = await resp.json();
  if (!idamJson.access_token) {
    throw new Error(`IDAM token response did not include access_token (${userLabel}: ${username})`);
  }
  return idamJson.access_token;
}

function validateIDAMTokenConfig(username, password, idamClientID, idamClientSecret, redirectUri, userLabel) {
  const missing = [];
  if (!username) missing.push('username');
  if (!password) missing.push('password');
  if (!idamClientID) missing.push('client_id');
  if (!idamClientSecret) missing.push('client_secret');
  if (!redirectUri) missing.push('redirect_uri');

  if (missing.length) {
    throw new Error(`IDAM token request skipped (${userLabel}): missing ${missing.join(', ')}`);
  }
}

async function cachedIDAMToken(username, password, idamClientID, idamClientSecret, redirectUri, userLabel) {
  validateIDAMTokenConfig(username, password, idamClientID, idamClientSecret, redirectUri, userLabel);
  return authCache.getOrCreate(
    ['ccpay-bubble', idamApiUrl, 'password', username, idamClientID, redirectUri],
    () => requestIDAMToken(username, password, idamClientID, idamClientSecret, redirectUri, userLabel)
  );
}

async function getIDAMToken(
  username = testConfig.TestProbateCaseWorkerUserName,
  password = testConfig.TestProbateCaseWorkerPassword,
  idamClientID = testConfig.TestClientID,
  idamClientSecret = testConfig.TestClientSecret,
  redirectUri = testConfig.TestRedirectURI,
  userLabel = 'probate user'
) {
  return cachedIDAMToken(
    username,
    password,
    idamClientID,
    idamClientSecret,
    redirectUri,
    userLabel
  );
}

async function getIDAMTokenForRefundApprover() {
  return cachedIDAMToken(
    testConfig.TestRefundsApproverUserName,
    testConfig.TestRefundsApproverPassword,
    testConfig.TestClientID,
    testConfig.TestClientSecret,
    testConfig.TestRedirectURI,
    'refund approver user'
  );
}


/**
 * Logs an error message and rethrows the error.
 *
 * This helper centralises error logging for HTTP / service calls. It logs:
 *  - a formatted message (provided by the caller) optionally including the
 *    numeric `status` property from the `error` object
 *  - the error object itself (so stack trace and details are captured by the logger)
 *
 * After logging it rethrows the original error so callers can handle or fail
 * the test as appropriate.
 *
 * @param {Error|Object} error - The error object to log and rethrow. May contain a `status` property.
 * @param {string} message - Human readable message describing the context of the error.
 * @throws {Error|Object} Re-throws the original `error` argument.
 */
function logAndThrowError(error, message) {
  const status = error && error.status ? ` status=${error.status}` : '';
  logger.error(`${message}.${status}`);
  logger.error(error);
  throw error;
}

async function getIDAMTokenForDivorceUser() {
  return cachedIDAMToken(
    testConfig.TestDivorceCaseWorkerUserName,
    testConfig.TestDivorceCaseWorkerPassword,
    testConfig.TestDivorceClientID,
    testConfig.TestDivorceClientSecret,
    testConfig.TestDivorceClientRedirectURI,
    'divorce user'
  );
}

async function getServiceToken(service = 'ccpay_bubble') {
  const headers = {'Content-Type': 'application/json'};
  const payload = JSON.stringify({microservice: service});
  const resp = await makeRequest(rpeServiceAuthApiUrl + s2sAuthPath, 'POST', headers, payload);
  const serviceToken = await resp.text();
  return serviceToken;
}

async function getUserID(idamToken, username = 'unknown') {
  if (username == 'unknown' || username == undefined) {
    username = testConfig.TestDivorceCaseWorkerUserName;
  }
  return authCache.getOrCreate(['ccpay-bubble', idamApiUrl, 'details', username], async () => {
    const url = `${idamApiUrl}/details`;
    const headers = {
      Authorization: `Bearer ${idamToken}`,
      'Content-Type': 'application/json'
    };
    let resp;
    try {
      resp = await makeRequest(url, 'GET', headers);
    } catch (error) {
      const message = `IDAM user details request failed (user: ${username})`;
      logAndThrowError(error, message);
    }
    console.log(resp);
    const responsePayload = await resp.json();
    return responsePayload.id;
  });
}

async function getCREATEEventForProbate(isException = false) {
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const userID = await getUserID(idamToken, testConfig.TestProbateCaseWorkerUserName);
  const serviceAuthorizationToken = await getServiceToken();
  let createTokenCCDEventRelativeBaseUrl;
  if (isException)
  {
    createTokenCCDEventRelativeBaseUrl = `/caseworkers/${userID}/jurisdictions/PROBATE/case-types/PROBATE_ExceptionRecord/event-triggers/createException/token`;
  } else {
    createTokenCCDEventRelativeBaseUrl = `/caseworkers/${userID}/jurisdictions/PROBATE/case-types/GrantOfRepresentation/event-triggers/createDraft/token`;
  }
  const url = `${ccdDataStoreApiUrl}${createTokenCCDEventRelativeBaseUrl}`;
  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceAuthorizationToken}`,
    'Content-Type': 'application/json'
  };
  const resp = await makeRequest(url, 'GET', headers);

  console.log(resp);
  const responsePayload = await resp.json();
  const createTokenValue = responsePayload.token;
  return createTokenValue;
}

async function getCREATEEventForDivorce() {
  const idamTokenForDivorce = await getIDAMTokenForDivorceUser();
  const userID = await getUserID(idamTokenForDivorce, testConfig.TestDivorceCaseWorkerUserName);
  const serviceAuthorizationToken = await getServiceToken();
  const createTokenCCDEventRelativeBaseUrl = `/caseworkers/${userID}/jurisdictions/DIVORCE/case-types/DIVORCE/event-triggers/createCase/token`;

  const url = `${ccdDataStoreApiUrl}${createTokenCCDEventRelativeBaseUrl}`
  const headers = {
    Authorization: `Bearer ${idamTokenForDivorce}`,
    ServiceAuthorization: `${serviceAuthorizationToken}`,
    'Content-Type': 'application/json'
  }
  const resp = await makeRequest(url, 'GET', headers);

  console.log(`Response : ${resp}`);
  const responsePayload = await resp.json();
  const createTokenValue = responsePayload.token;
  return createTokenValue;
}

async function getCREATEEventForPRL() {
  const username = testConfig.TestPRLCaseWorkerUserName;
  const password = testConfig.TestPRLCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const userID = await getUserID(idamToken, testConfig.TestPRLCaseWorkerUserName);
  const serviceAuthorizationToken = await getServiceToken();
  const createTokenCCDEventRelativeBaseUrl = `/caseworkers/${userID}/jurisdictions/PRIVATELAW/case-types/PRLAPPS/event-triggers/testingSupportDummySolicitorCreate/token`;

  const url = `${ccdDataStoreApiUrl}${createTokenCCDEventRelativeBaseUrl}`;
  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceAuthorizationToken}`,
    'Content-Type': 'application/json'
  };
  const resp = await makeRequest(url, 'GET', headers);

  console.log(resp);
  const responsePayload = await resp.json();
  const createTokenValue = responsePayload.token;
  return createTokenValue;
}

async function CaseValidation(flag) {
  console.log(`${flag} case validation`);

  const disablePath = `/api/ff4j/store/features/caseref-validation/${flag}`;
  const resp = await makeRequest(paymentBaseUrl + disablePath, 'POST', {'Content-Type': 'application/json'});

  return resp.status;
}

async function createACCDCaseForProbate(isException = false) {
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken();
  let createToken = await getCREATEEventForProbate(isException);

  let createCCDCaseBody;
  let probateCCDCreateCaseRelativeBaseUrl;

  if (isException) {
    probateCCDCreateCaseRelativeBaseUrl = '/case-types/PROBATE_ExceptionRecord/cases';
    createCCDCaseBody = JSON.stringify({
      data: {
        journeyClassification: null,
        poBox: null,
        poBoxJurisdiction: null,
        deliveryDate: null,
        openingDate: null,
        scannedDocuments: [],
        scanOCRData: [],
        formType: null
      },
      event: {
        id: "createException",
        summary: "",
        description: ""
      },
      event_token: `${createToken}`,
      ignore_warning: false,
      draft_id: null
    });
  } else {
    probateCCDCreateCaseRelativeBaseUrl = '/case-types/GrantOfRepresentation/cases';
    createCCDCaseBody = JSON.stringify({
      data: {}, event:
        {id: 'createDraft', summary: '', description: ''},
      event_token: `${createToken}`,
      ignore_warning: false,
      draft_id: null
    });
  }

  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json',
    experimental: true
  };

  const probateCaseCreatedResponse = await makeRequest(
    ccdDataStoreApiUrl + probateCCDCreateCaseRelativeBaseUrl,
    'POST',
    headers,
    createCCDCaseBody
  );

  const ccdCaseNumberPayload = await probateCaseCreatedResponse.json();
  console.log(`CCD Case number created for the test: ${ccdCaseNumberPayload.id}`);
  return ccdCaseNumberPayload.id;
}

async function createAExceptionCCDCaseForProbate() {
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken();
  const createToken = await getCREATEEventForProbate(true);

  const createCCDCaseBody = JSON.stringify({
    data: {}, event:
      {id: 'createDraft', summary: '', description: ''},
    event_token: `${createToken}`,
    ignore_warning: false,
    draft_id: null
  });

  const probateCCDCreateCaseRelativeBaseUrl = '/case-types/GrantOfRepresentation/cases';

  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json',
    experimental: true
  };


  const probateCaseCreatedResponse = await makeRequest(
    ccdDataStoreApiUrl + probateCCDCreateCaseRelativeBaseUrl,
    'POST',
    headers,
    createCCDCaseBody
  );

  const ccdCaseNumberPayload = await probateCaseCreatedResponse.json();
  console.log(`CCD Case number created for the test: ${ccdCaseNumberPayload.id}`);
  return ccdCaseNumberPayload.id;
}

async function createACCDCaseForDivorce() {
  const idamTokenForDivorce = await getIDAMTokenForDivorceUser();
  const serviceToken = await getServiceToken();
  const createToken = await getCREATEEventForDivorce();

  const createCCDDivorceCaseBody = JSON.stringify({
    data: {LanguagePreferenceWelsh: 'No'},
    event: {
      id: 'createCase',
      summary: 'TESTING',
      description: 'Testing'
    },
    event_token: `${createToken}`,
    ignore_warning: false,
    draft_id: null
  });

  const url = ccdDataStoreApiUrl + '/case-types/DIVORCE/cases';
  const headers = {
    Authorization: `Bearer ${idamTokenForDivorce}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json',
    experimental: true
  }

  const divorceCaseCreatedResponse = await makeRequest(url, 'POST', headers, createCCDDivorceCaseBody);

  const ccdCaseNumberPayload = await divorceCaseCreatedResponse.json();
  const ccdCaseNumber = ccdCaseNumberPayload.id;
  console.log(`The value of the CCDCaseNumber : ${ccdCaseNumber}`);
  return ccdCaseNumber;
}

async function createACCDCaseForPRL() {
  const username = testConfig.TestPRLCaseWorkerUserName;
  const password = testConfig.TestPRLCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken();
  const createToken = await getCREATEEventForPRL();

  const createCCDCaseBody = JSON.stringify({
    data: {
      caseTypeOfApplication: "C100",
      c100ConfidentialityStatementDisclaimer: [
        "confidentialityStatementUnderstood"
      ],
      applicantCaseName: "Test Case"
    },
    event: {
      id: "testingSupportDummySolicitorCreate",
      summary: "",
      description: ""
    },
    event_token: `${createToken}`,
    ignore_warning: false,
    draft_id: null
  });

  const prlCCDCreateCaseRelativeBaseUrl = '/case-types/PRLAPPS/cases';

  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json',
    experimental: true
  };

  const prlCaseCreatedResponse = await makeRequest(
    ccdDataStoreApiUrl + prlCCDCreateCaseRelativeBaseUrl,
    'POST',
    headers,
    createCCDCaseBody
  );
  const ccdCaseNumberPayload = await prlCaseCreatedResponse.json();
  console.log(`CCD Case number created for the test: ${ccdCaseNumberPayload.id}`);
  return ccdCaseNumberPayload.id;
}

async function rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber) {
  const lag_time = 20;
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken(microservice);
  const rollbackPaymentDateByCCDNumberEndPoint = `/payments/ccd_case_reference/${ccdCaseNumber}/lag_time/${lag_time}`;
  const url = paymentBaseUrl + rollbackPaymentDateByCCDNumberEndPoint;
  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json'
  }

  await makeRequest(url, 'PATCH', headers);
}

async function getPBAPaymentByCCDCaseNumber(idamToken, serviceToken, ccdCaseNumber) {
  const getPaymentByCCDNumberEndPoint = `/reconciliation-payments?ccd_case_number=${ccdCaseNumber}`;
  const url = paymentBaseUrl + getPaymentByCCDNumberEndPoint;
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const paymentLookUpResponseString = await makeRequest(url, 'GET', headers);

  const paymentLookupObject = await paymentLookUpResponseString.json();
  return paymentLookupObject;
}

function paymentsFromLookup(paymentLookupObject) {
  if (!paymentLookupObject || !Array.isArray(paymentLookupObject.payments)) {
    return [];
  }
  return paymentLookupObject.payments;
}

async function waitForPBAPaymentByCCDCaseNumber(idamToken, serviceToken, ccdCaseNumber, options = {}) {
  const lookupFn = options.lookupFn || getPBAPaymentByCCDCaseNumber;

  return pollUntil(`PBA payment for CCD case ${ccdCaseNumber}`, async () => {
    const paymentLookupObject = await lookupFn(idamToken, serviceToken, ccdCaseNumber);
    const payments = paymentsFromLookup(paymentLookupObject);
    return payments.length > 0 ? paymentLookupObject : false;
  }, {
    timeoutMs: options.timeoutMs,
    intervalMs: options.intervalMs,
    sleepFn: options.sleepFn,
    nowFn: options.nowFn
  });
}

async function createAFailedPBAPayment() {
  const url = paymentBaseUrl + '/credit-account-payments';
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const accountNumber = testConfig.TestAccountNumberInActive;
  const serviceToken = await getServiceToken(microservice);

  // eslint-disable-next-line no-magic-numbers
  const ccdCaseNumber = numUtil.randomInt(1, 9999999999999999);
  console.log(`The value of the CCD Case Number : ${ccdCaseNumber}`);

  const saveBody = JSON.stringify({
    account_number: `${accountNumber}`,
    amount: 215,
    case_reference: '1253656',
    ccd_case_number: `${ccdCaseNumber}`,
    currency: 'GBP',
    customer_reference: 'string',
    description: 'string',
    fees: [
      {
        calculated_amount: 215,
        code: 'FEE0226',
        fee_amount: 215,
        version: '3',
        volume: 1
      }
    ],
    organisation_name: 'string',
    service: 'PROBATE',
    site_id: 'AA08'
  });
  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  }

  const response = await makeRequest(url, 'POST', headers, saveBody);

  const payload = await response.json();
  console.log(`The value of the response status code : ${response.status}`);
  const paymentReference = payload.reference;

  await rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber);


  const paymentDetails = {
    ccdCaseNumber: `${ccdCaseNumber}`,
    paymentReference: `${paymentReference}`
  };
  return paymentDetails;
}

async function createAServiceRequest(hmctsorgid, calculatedAmount, feeCode, version, volume, ccdCaseNumber, callBackUrl = 'http://probate-back-office-aat.service.core-compute-aat.internal/payment/gor-payment-request-update') {
  const url = paymentBaseUrl + '/service-request';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken();
  if (paymentBaseUrl.includes("demo")) {
    callBackUrl = callBackUrl.replaceAll("aat", "demo");
  }

  // eslint-disable-next-line no-magic-numbers
  console.log(`The value of the CCD Case Number : ${ccdCaseNumber}`);

  const saveBody = JSON.stringify({
    call_back_url: callBackUrl,
    case_payment_request: {
      action: 'Action 1',
      responsible_party: 'Party 1'
    },
    case_reference: '123245677',
    ccd_case_number: `${ccdCaseNumber}`,
    fees: [
      {
        calculated_amount: calculatedAmount,
        code: `${feeCode}`,
        version: `${version}`,
        volume: volume
      }
    ],
    hmcts_org_id: `${hmctsorgid}`
  });
  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const cSRRS = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${cSRRS.status}`);

  const createServiceRequestLookupObject = await cSRRS.json();
  const serviceRequestReference = createServiceRequestLookupObject.service_request_reference;
  const serviceRequestResponseDetails = {
    ccdCaseNumber: `${ccdCaseNumber}`,
    serviceRequestReference: `${serviceRequestReference}`
  };
  // console.log(`The Payment Details Object${JSON.stringify(paymentDetails)}`);
  return serviceRequestResponseDetails;
}

async function cancelServiceRequest(serviceRequestReference, isAutoCancel = false) {
  const url = paymentBaseUrl + `/service-request/${serviceRequestReference}/cancel`;
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const serviceToken = await getServiceToken();
  let response;

  if (isAutoCancel) {
    const headers = {
      ServiceAuthorization: `Bearer ${serviceToken}`
    };
    response = await makeRequest(url, 'POST', headers);
  } else {
    const saveBody = JSON.stringify({
      reason: 'Cancel SR Test',
    });
    const headers = {
      Authorization: `${idamToken}`,
      ServiceAuthorization: `Bearer ${serviceToken}`,
      'Content-Type': 'application/json'
    };
    response = await makeRequest(url, 'POST', headers, saveBody);
  }

  console.log(`The value of the response status code : ${response.status}`);
}

async function initiateCardPaymentForServiceRequest(amount, serviceRequestReference, returnUrl = 'https://paymentoutcome-web.aat.platform.hmcts.net/payment') {
  const url = paymentBaseUrl + `/service-request/${serviceRequestReference}/card-payments`;
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);

  if (paymentBaseUrl.includes("int-demo")) {
    returnUrl = returnUrl.replaceAll("web.aat", "web-int.demo");
  } else if (paymentBaseUrl.includes("demo")) {
    returnUrl = returnUrl.replaceAll("aat", "demo");
  }

  const serviceToken = await getServiceToken(microservice);

  // eslint-disable-next-line no-magic-numbers
  const saveBody = JSON.stringify({
    amount: amount,
    currency: 'GBP',
    language: 'en',
    'return-url': returnUrl
  });

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${response.status}`);
  const responsePayload = await response.json();
  return responsePayload;
}

async function initiateCardPaymentForCitizen(ccdCaseNumber, service, feeCode, amount, version, volume, siteId, returnUrl = 'https://probate.aat.platform.hmcts.net/payment-status') {
  const url = paymentBaseUrl + `/card-payments`;
  const microservice = 'probate_frontend';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);

  if (paymentBaseUrl.includes("demo")) {
    returnUrl = returnUrl.replaceAll("aat", "demo");
  }

  const serviceToken = await getServiceToken(microservice);

  // eslint-disable-next-line no-magic-numbers
  const saveBody = JSON.stringify({
    amount: amount,
    case_reference: "test",
    ccd_case_number: ccdCaseNumber,
    currency: "GBP",
    description: "Testing",
    fees: [
      {
        calculated_amount: amount,
        code: feeCode,
        version: version,
        volume: volume
      }
    ],
    service: service,
    site_id: siteId
  });

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'return-url': returnUrl,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${response.status}`);
  const responsePayload = await response.json();
  return responsePayload;
}

async function createAPBAPayment(amount, feeCode, version, volume, customerReference = 'ABC98989/65654') {
  const url = paymentBaseUrl + '/credit-account-payments';
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const accountNumber = testConfig.TestAccountNumberActive;

  const serviceToken = await getServiceToken(microservice);

  // eslint-disable-next-line no-magic-numbers
  const ccdCaseNumber = await createACCDCaseForProbate();
  console.log(`The value of the CCD Case Number : ${ccdCaseNumber}`);
  const saveBody = JSON.stringify({
    account_number: `${accountNumber}`,
    amount: amount,
    case_reference: '1253656',
    ccd_case_number: `${ccdCaseNumber}`,
    currency: 'GBP',
    customer_reference: `${customerReference}`,
    description: 'string',
    fees: [
      {
        calculated_amount: amount,
        code: `${feeCode}`,
        fee_amount: amount,
        version: `${version}`,
        volume: volume
      }
    ],
    organisation_name: 'string',
    service: 'PROBATE',
    site_id: 'ABA6'
  });

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${response.status}`);

  const paymentLookupObject = await waitForPBAPaymentByCCDCaseNumber(idamToken, serviceToken, ccdCaseNumber);
  await rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber);

  const paymentDetails = {
    ccdCaseNumber: `${ccdCaseNumber}`,
    paymentReference: `${paymentLookupObject.payments[0].payment_reference}`
  };
  return paymentDetails;
}

async function createAPBAPaymentForExistingCase(amount, feeCode, version, volume, ccdCaseNumber, customerReference = 'ABC98989/65654') {
  const url = paymentBaseUrl + '/credit-account-payments';
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const accountNumber = testConfig.TestAccountNumberActive;

  const serviceToken = await getServiceToken(microservice);

  // eslint-disable-next-line no-magic-numbers
  // const ccdCaseNumber = await createACCDCaseForProbate();
  console.log(`The value of the CCD Case Number : ${ccdCaseNumber}`);
  const saveBody = JSON.stringify({
    account_number: `${accountNumber}`,
    amount: amount,
    case_reference: '1253656',
    ccd_case_number: `${ccdCaseNumber}`,
    currency: 'GBP',
    customer_reference: `${customerReference}`,
    description: 'string',
    fees: [
      {
        calculated_amount: amount,
        code: `${feeCode}`,
        fee_amount: amount,
        version: `${version}`,
        volume: volume
      }
    ],
    organisation_name: 'string',
    service: 'PROBATE',
    site_id: 'ABA6'
  });

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${response.status}`);

  const paymentDetails = await waitForPBAPaymentByCCDCaseNumber(idamToken, serviceToken, ccdCaseNumber);
  await rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber);

  return paymentDetails;
}

async function createAPBAPaymentForNumberOfFees(ccdCaseNumber, fees, customerReference = 'ABC01234/12345') {
  const url = paymentBaseUrl + '/credit-account-payments';
  const microservice = 'cmc';
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const accountNumberPBA = testConfig.TestAccountNumberActive;

  const serviceToken = await getServiceToken(microservice);

  // Calculate the total amount from all fees.
  const amount = fees.reduce(
    (total, fee) => total + Number(fee.calculated_amount),
    0
  );

  // eslint-disable-next-line no-magic-numbers
  console.log(`The value of the CCD Case Number : ${ccdCaseNumber}`);
  const saveBody = JSON.stringify({
    account_number: `${accountNumberPBA}`,
    amount: amount,
    case_reference: '1253656',
    ccd_case_number: `${ccdCaseNumber}`,
    currency: 'GBP',
    customer_reference: `${customerReference}`,
    description: 'string',
    fees,
    organisation_name: 'string',
    service: 'PROBATE',
    site_id: 'ABA6'
  });

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The value of the response status code : ${response.status}`);

  const paymentDetails = await getPBAPaymentByCCDCaseNumber(idamToken, serviceToken, ccdCaseNumber);

  return paymentDetails;
}

async function getPaymentGroupRef(serviceToken, ccdCaseNumberFormatted) {
  const ccdNumber = ccdCaseNumberFormatted;
  const saveBody = JSON.stringify({
    'fees': [
      {
        'code': 'FEE0239',
        'version': '3',
        'calculated_amount': '250',
        'memo_line': 'RECEIPT OF FEES - Family appeal other',
        'natural_account_code': 4481102170,
        'ccd_case_number': `${ccdNumber}`,
        'jurisdiction1': 'family',
        'jurisdiction2': 'court of protection',
        'description': 'Appeal fee Article 5.',
        'volume': 1,
        'fee_amount': 250
      }
    ]
  });
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const url = `${paymentBaseUrl}/payment-groups`;
  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The response Status Code for paymentGroups : ${response.status}`);

  const responsePayload = await response.json();
  const paymentGroupRefernce = responsePayload.payment_group_reference;
  return paymentGroupRefernce;
}

async function recordBouncebackFailure(serviceToken, ccdNumber, paymentRCRefernce) {
  console.log('*date time is' + stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ())

  const failureReference = 'FR-267-CC14-' + numUtil.getRandomNumber(9, 999999999);
  const saveBody = JSON.stringify({
    'additional_reference': 'AR1234556',
    'amount': 250,
    'ccd_case_number': `${ccdNumber}`,
    'event_date_time': stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ(),
    'failure_reference': `${failureReference}`,
    'payment_reference': `${paymentRCRefernce}`,
    'reason': 'RR001'
  });

  const url = `${paymentBaseUrl}/payment-failures/bounced-cheque`;
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The response Status Code for bounceCheque : ${response.status}`);

  return failureReference;
}

async function recordChargeBackFailure(serviceToken, ccdCaseNumber, paymentRef) {
  const failureReference = 'FR-367-CC14-' + numUtil.getRandomNumber(9, 999999999);
  const saveBody = {
    'additional_reference': 'AR1234556',
    'amount': 100,
    'ccd_case_number': `${ccdCaseNumber}`,
    'event_date_time': stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ(),
    'has_amount_debited': 'Yes',
    'failure_reference': `${failureReference}`,
    'payment_reference': `${paymentRef}`,
    'reason': 'RR001'
  };

  const url = `${paymentBaseUrl}/payment-failures/chargeback`
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'POST', headers, JSON.stringify(saveBody));

  console.log(`The response Status Code for chargeBack : ${response.status}`);
  return saveBody;
}

async function recordChargeBackFailureEvent(serviceToken, ccdCaseNumber, paymentRef) {

  const failureReference = 'FR-367-CC14-' + numUtil.getRandomNumber(9, 999999999);
  const saveBody = {
    'additional_reference': 'AR1234556',
    'amount': 215,
    'ccd_case_number': `${ccdCaseNumber}`,
    'event_date_time': stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ(),
    'has_amount_debited': 'Yes',
    'failure_reference': `${failureReference}`,
    'payment_reference': `${paymentRef}`,
    'reason': 'RR001'
  };

  const url = `${paymentBaseUrl}/payment-failures/chargeback`
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, JSON.stringify(saveBody));
  console.log(`The response Status Code for chargeBack : ${response.status}`);
  return saveBody;
}

async function patchFailureReference(serviceToken, failureReference) {
  const saveBody = JSON.stringify({
    'representment_date': stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ(),
    'representment_status': 'Yes'
  });
  const url = `${paymentBaseUrl}/payment-failures/${failureReference}`;
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'PATCH', headers, saveBody);
  console.log(`The response Status Code for patchFailureReference : ${response.status}`);
}

async function patchFailureReferenceNo(serviceToken, failureReference) {
  const saveBody = JSON.stringify({
    'representment_date': stringUtil.getTodayDateTimeInYYYYMMDDTHHMMSSZ(),
    'representment_status': 'No'
  });
  const url = `${paymentBaseUrl}/payment-failures/${failureReference}`;
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'PATCH', headers, saveBody);
  console.log(`The response Status Code for patchFailureReference : ${response.status}`);
}

async function recordBulkScanPayments(serviceToken, ccdCaseNumberFormatted, paymentGroupRef, dcnNumber) {
  const ccdNumber = ccdCaseNumberFormatted;
  const document_control_number = dcnNumber;
  const saveBody = JSON.stringify({
    'amount': 250,
    'payment_method': 'CHEQUE',
    'ccd_case_number': `${ccdNumber}`,
    'payment_channel': {
      'description': '',
      'name': 'bulk scan'
    },
    'payment_status': {
      'description': 'bulk scan payment completed',
      'name': 'success'
    },
    'currency': 'GBP',
    'giro_slip_no': 1234,
    'banked_date': '2022-06-18T00:00:00.000+0000',
    'payer_name': 'CCD User1',
    'document_control_number': `${document_control_number}`,
    'requestor': 'PROBATE',
    'site_id': 'AA01'
  });
  const url = `${paymentBaseUrl}/payment-groups/${paymentGroupRef}/bulk-scan-payments`;
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'POST', headers, saveBody);
  console.log(`The response Status Code for recordBulkScanPayment : ${response.status}`);
  const responsePayload = await response.json();
  return responsePayload.reference;
}

async function bulkScanExelaRecord(serviceToken, amount, creditSlipNumber,
                                   bankedDate, dcnNumber, paymentMethod) {
  const url = bulkScanApiUrl + '/bulk-scan-payment';

  const saveBody = JSON.stringify({
    amount: `${amount}`,
    bank_giro_credit_slip_number: `${creditSlipNumber}`,
    banked_date: `${bankedDate}`,
    currency: 'GBP',
    document_control_number: `${dcnNumber}`,
    method: `${paymentMethod}`
  });
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'POST', headers, saveBody);
  return response.status;
}

async function bulkScanRecord(serviceToken, ccdNumber, dcnNumber, siteId, exception) {
  const url = bulkScanApiUrl + '/bulk-scan-payments';

  const saveBody = {
    ccd_case_number: `${ccdNumber}`,
    document_control_numbers: [`${dcnNumber}`],
    is_exception_record: exception,
    site_id: `${siteId}`
  };
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };

  const response = await makeRequest(url, 'POST', headers, JSON.stringify(saveBody));
  return response.status;
}

async function bulkScanCcdWithException(serviceToken, ccdNumber, exceptionCCDNumber) {
  console.log('Creating bulk Scan Case linked to Exception CCD');

  const url = bulkScanApiUrl + '/bulk-scan-payments' + `?exception_reference=${exceptionCCDNumber}`;

  console.log(`This is the Actual Case Number : ${ccdNumber}`);
  const saveBody = JSON.stringify({ccd_case_number: `${ccdNumber}`});
  const headers = {
    ServiceAuthorization: `Bearer ${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'PUT', headers, saveBody);
  return response.status;
}

async function bulkScanCcdLinkedException(exceptionCcdNumber, serviceToken) {
  // const numberTwo = 2;
  const successResponse = 200;

  const ccdNumber = await createACCDCaseForProbate();
  console.log(`The value of Actual CCDCaseNumber : ${ccdNumber}`);
  const responseCode = await bulkScanCcdWithException(serviceToken, ccdNumber,
    exceptionCcdNumber).catch(error => {
    logger.log(error);
  });
  if (responseCode === successResponse) console.log('CCD link to exception created');
  else console.log('CCD link to exception NOT created');

  return ccdNumber;
}

async function createBulkScanRecords(siteId, amount, paymentMethod, exception, linkedCcd = false) {
  const numberSeven = 7;
  const creditSlipNumber = '312312';
  const serviceToken = await getServiceToken();
  const bankedDate = stringUtil.getTodayDateInYYYYMMDD();
  const successResponse = 201;

  const randomNumber = numUtil.getRandomNumber(numberSeven);
  let dcnNumber = stringUtil.getTodayDateAndTimeInString() + randomNumber;
  const responseDcnCode = await bulkScanExelaRecord(serviceToken, amount,
    creditSlipNumber, bankedDate, dcnNumber, paymentMethod).catch(error => {
    logger.log(error);
  });
  console.log('***responseDcnCode - ' + responseDcnCode);

  if (responseDcnCode === successResponse) console.log('DCN Created');
  else console.log('CCD Case NOT Created');

  const ccdNumberExceptionRecord = await createACCDCaseForProbate(exception);
  const responseCcdCode = await bulkScanRecord(serviceToken, ccdNumberExceptionRecord, dcnNumber,
    siteId, exception).catch(error => {
    logger.log(error);
  });

  console.log('***responseCcdCode - ' + responseCcdCode);

  if (responseCcdCode === successResponse) console.log('CCD Case Created');
  else console.log('CCD Case NOT Created');

  if (linkedCcd) {
    const ccdNumberLinked = await bulkScanCcdLinkedException(ccdNumberExceptionRecord,
      serviceToken);
    console.log('***ccdNumberLinked - ' + ccdNumberLinked);
    return [dcnNumber, ccdNumberLinked, ccdNumberExceptionRecord];
  }
  return [dcnNumber, ccdNumberExceptionRecord];
}

async function bulkScanNormalCcd(siteId, amount, paymentMethod) {
  const bulkDcnCcd = await createBulkScanRecords(siteId, amount, paymentMethod, false);
  return bulkDcnCcd;
}

async function bulkScanPaymentForExistingNormalCase(siteId, amount, paymentMethod, ccdCaseNumber) {
  const numberSeven = 7;
  const creditSlipNumber = '967865';
  const serviceToken = await getServiceToken();
  const bankedDate = stringUtil.getTodayDateInYYYYMMDD();
  const successResponse = 201;

  const randomNumber = numUtil.getRandomNumber(numberSeven);
  let dcnNumber = stringUtil.getTodayDateAndTimeInString() + randomNumber;
  const responseExelaRecord = await bulkScanExelaRecord(serviceToken, amount,
    creditSlipNumber, bankedDate, dcnNumber, paymentMethod).catch(error => {
    logger.log(error);
  });
  if (responseExelaRecord === successResponse) console.log('Exela record created');
  else console.log('Exela record not created');

  const responseBulkScanRecord = await bulkScanRecord(serviceToken, ccdCaseNumber, dcnNumber,
    siteId, 'false').catch(error => {
    logger.log(error);
  });
  if (responseBulkScanRecord === successResponse) console.log('BulkScan record created');
  else console.log('BulkScan record not created');
  return dcnNumber;
}

async function getPaymentReferenceUsingCCDCaseNumber(ccdCaseNumber, dcnNumber) {
  const serviceToken = await getServiceToken();
  const paymentGroupRef = await getPaymentGroupRef(serviceToken, ccdCaseNumber);
  const paymentRCRef = await recordBulkScanPayments(serviceToken, ccdCaseNumber, paymentGroupRef, dcnNumber);
  const failurereference = await recordBouncebackFailure(serviceToken, ccdCaseNumber, paymentRCRef);
  await patchFailureReference(serviceToken, failurereference);
  const todayDateInDDMMMYYYY = stringUtil.getTodayDateInDDMMMYYYY();
  return [paymentRCRef, failurereference, todayDateInDDMMMYYYY];

}

async function getPaymentReferenceUsingCCDCaseNumberForOverPayments(ccdCaseNumber) {
  const serviceToken = await getServiceToken();
  const paymentGroupRef = await getPaymentGroupRef(serviceToken, ccdCaseNumber);
  const paymentRCRef = await recordBulkScanPayments(serviceToken, ccdCaseNumber, paymentGroupRef);
  return paymentGroupRef;

}

async function getPaymentDetailsPBA(ccdCaseNumber, paymentRef) {
  const serviceToken = await getServiceToken();
  const failurereference = await recordChargeBackFailure(serviceToken, ccdCaseNumber, paymentRef);
  await patchFailureReferenceNo(serviceToken, failurereference.failure_reference);
  const todayDateInDDMMMYYYY = stringUtil.getTodayDateInDDMMMYYYY();
  return [paymentRef, failurereference.failure_reference, todayDateInDDMMMYYYY];

}

async function getPaymentDetailsPBAForChargebackEvent(ccdCaseNumber, paymentRef) {
  const serviceToken = await getServiceToken();
  const failurereference = await recordChargeBackFailureEvent(serviceToken, ccdCaseNumber, paymentRef);
  await patchFailureReferenceNo(serviceToken, failurereference.failure_reference);
  const todayDateInDDMMMYYYY = stringUtil.getTodayDateInDDMMMYYYY();
  return [paymentRef, failurereference.failure_reference, todayDateInDDMMMYYYY];

}

async function getPaymentDetailsPBAForServiceStatus(ccdCaseNumber, paymentRef) {
  const serviceToken = await getServiceToken();
  const failurereference = await recordChargeBackFailure(serviceToken, ccdCaseNumber, paymentRef);
  return failurereference;

}

async function bulkScanExceptionCcd(siteId, amount, paymentMethod) {
  const bulkDcnExceptionCcd = await createBulkScanRecords(siteId, amount, paymentMethod, true);
  return bulkDcnExceptionCcd;
}

async function bulkScanCcdLinkedToException(siteId, amount, paymentMethod) {
  const bulkDcnExpCcd = await createBulkScanRecords(siteId, amount, paymentMethod, true, true);
  return bulkDcnExpCcd;
}

async function updateRefundStatusByRefundReference(refundReference, reason, status) {
  const serviceToken = await getServiceToken();
  const idamToken = await getIDAMTokenForRefundApprover();
  const url = refundsApiUrl + `/refund/${refundReference}`

  const saveBody = JSON.stringify({
    reason: `${reason}`,
    status: `${status}`,
  });
  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'PATCH', headers, saveBody);
  console.log(`The response Status Code for refund update : ${response.status}`);
}

async function updateRefundStatusByApprover(refundReference, reviewerAction = 'APPROVE', reason = '', code='') {
  const serviceToken = await getServiceToken();
  const idamToken = await getIDAMTokenForRefundApprover();
  const url = refundsApiUrl + `/refund/${refundReference}/action/${reviewerAction}`

  const saveBody = JSON.stringify({
    code: `${code}`,
    reason: `${reason}`
  });
  const headers = {
    Authorization: `Bearer ${idamToken}`,
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/json'
  };
  const response = await makeRequest(url, 'PATCH', headers, saveBody);
  console.log(`The response Status Code for refund update by approver : ${response.status}`);
}

async function updateCardPaymentStatus() {
  const serviceToken = await getServiceToken();
  const username = testConfig.TestProbateCaseWorkerUserName;
  const password = testConfig.TestProbateCaseWorkerPassword;
  const idamToken = await getIDAMToken(username, password);
  const url = paymentBaseUrl + '/jobs/card-payments-status-update'

  const headers = {
    Authorization: `${idamToken}`,
    ServiceAuthorization: `${serviceToken}`
  };
  const response = await makeRequest(url, 'PATCH', headers);
  console.log(`The response Status Code for Card payment status update : ${response.status}`);
}

async function updatePaymentStatusWithPciPalCallbackResponse(paymentRcReference, amount, transactionResult) {
  const serviceToken = await getServiceToken();
  const url = paymentBaseUrl + '/telephony/callback'
  const headers = {
    ServiceAuthorization: `${serviceToken}`,
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  const body = `orderReference=${paymentRcReference}&orderAmount=${amount}&transactionResult=${transactionResult}`;
  const response = await makeRequest(url, 'POST', headers, body);
  console.log(`The response Status Code for Card payment status update : ${response.status}`);
}

async function createFee(validFrom, validTo, feeKeyword, memoLineNumber, amount) {
  const username = testConfig.TestFeeRegEditorUserName;
  const password = testConfig.TestFeeRegEditorPassword;
  const accessToken = await getIDAMToken(username, password);
  const data = {
    version: {
      description: 'PayBubble',
      status: 'draft',
      version: 1,
      valid_from: validFrom,
      valid_to: validTo,
      flat_amount: {
        amount: amount
      },
      memo_line: memoLineNumber,
      statutory_instrument: feeKeyword,
      last_amending_si: feeKeyword,
      consolidated_fee_order_name: feeKeyword,
      direction: 'enhanced',
      reason_for_update: 'New Fee Creation',
      si_ref_id: feeKeyword,
      natural_account_code: '232425'
    },
    jurisdiction1: 'family',
    jurisdiction2: 'probate registry',
    service: 'probate',
    channel: 'default',
    event: 'issue',
    keyword: feeKeyword,
    applicant_type: 'all'
  };
  return fetch(`${feesRegisterApiUrl}/fees-register/fixed-fees`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + accessToken},
    body: JSON.stringify(data)
  }).then(response => {
    if (response.status !== 201) {
      console.log(`Error creating the fee, response: ${response.status}`);
      throw new Error(`Error creating the fee, response: ${response.status}`);
    }
    const location = response.headers.get('location');
    const feeCode = location.split('/');
    console.log(`New PayBubble Testing fee created: ${feeCode[3]}`);
    return feeCode[3];
  });
}

async function submitFeeForReview(feeCode, version) {
  const username = testConfig.TestFeeRegEditorUserName;
  const password = testConfig.TestFeeRegEditorPassword;
  const accessToken = await getIDAMToken(username, password);
  return fetch(`${feesRegisterApiUrl}/fees/${feeCode}/versions/${version}/submit-for-review`, {
    method: 'PATCH',
    headers: {'Authorization': 'Bearer ' + accessToken}
  }).then(response => {
    if (response.status !== 204) {
      throw new Error(`Error submitting fee ${feeCode} version ${version} for approval, response: ${response.status}`);
    }
  });
}

async function approveFee(feeCode, version) {
  const username = testConfig.TestFeeRegApproverUserName;
  const password = testConfig.TestFeeRegApproverPassword;
  const accessToken = await getIDAMToken(username, password);
  return fetch(`${feesRegisterApiUrl}/fees/${feeCode}/versions/${version}/approve`, {
    method: 'PATCH',
    headers: {'Authorization': 'Bearer ' + accessToken}
  }).then(response => {
    if (response.status !== 204) {
      throw new Error(`Error approving fee ${feeCode} version ${version}, response: ${response.status}`);
    }
  });
}

async function createFeeVersion(validFrom, validTo, feeCode, version, feeKeyword, memoLineNumber, amount) {
  const username = testConfig.TestFeeRegEditorUserName;
  const password = testConfig.TestFeeRegEditorPassword;
  const accessToken = await getIDAMToken(username, password);
  const data =
    {
      description: 'PayBubble',
      status: 'draft',
      version: version,
      valid_from: validFrom,
      valid_to: validTo,
      flat_amount: {
        amount: amount
      },
      memo_line: memoLineNumber,
      statutory_instrument: feeKeyword,
      last_amending_si: feeKeyword,
      consolidated_fee_order_name: feeKeyword,
      direction: 'enhanced',
      reason_for_update: 'New Fee version Creation',
      si_ref_id: feeKeyword,
      natural_account_code: '232425'
    };
  return fetch(`${feesRegisterApiUrl}/fees/${feeCode}/versions`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + accessToken},
    body: JSON.stringify(data)
  }).then(response => {
    if (response.status !== 201) {
      throw new Error(`Error creating fee ${feeCode} version ${version}, response: ${response.status}`);
    }
  });
}

async function searchForPayBubbleTestingFees(description = 'PayBubble') {
  const username = testConfig.TestFeeRegEditorUserName;
  const password = testConfig.TestFeeRegEditorPassword;
  const accessToken = await getIDAMToken(username, password);
  return fetch(`${feesRegisterApiUrl}/fees-register/fees?description=${description}`, {
    method: 'GET',
    headers: {'Authorization': 'Bearer ' + accessToken}
  }).then(response => {
    if (response.status !== 200) {
      console.log(`Error searching for fees, response: ${response.status}`);
    }
    return response.json();
  }).catch(err => {
    console.log(err);
  });
}

async function fetchAllFees() {
  const username = testConfig.TestFeeRegEditorUserName;
  const password = testConfig.TestFeeRegEditorPassword;
  const accessToken = await getIDAMToken(username, password);
  return fetch(`${feesRegisterApiUrl}/fees-register/fees`, {
    method: 'GET',
    headers: {'Authorization': 'Bearer ' + accessToken}
  }).then(response => {
    if (response.status !== 200) {
      console.log(`Error fetching all fees, response: ${response.status}`);
    }
    return response.json();
  }).catch(err => {
    console.log(err);
  });
}

async function createInflationTestingFee() {
  const feeKeyword = "SN" + new Date().valueOf().toString();
  const memoLineNumber = faker.random.number(99999);
  let feeCode;
  let fromDate = new Date();
  fromDate.setDate(fromDate.getDate() - 2);
  let toDate = new Date();
  toDate.setDate(toDate.getDate() - 1);
  feeCode = await createFee(fromDate.toISOString(), toDate.toISOString(), feeKeyword, memoLineNumber, 100);
  await submitFeeForReview(feeCode, 1);
  await approveFee(feeCode, 1);
  fromDate.setDate(new Date().getDate());
  toDate.setMonth(new Date().getMonth() + 6);
  await createFeeVersion(fromDate.toISOString(), toDate.toISOString(), feeCode, 2, feeKeyword, memoLineNumber, 150);
  await submitFeeForReview(feeCode, 2);
  await approveFee(feeCode, 2);

  await pollUntil(`fee ${feeCode} to become searchable via description`, async (attempt) => {
    const fees = await searchForPayBubbleTestingFees();
    const found = JSON.stringify(fees || {}).includes(`"${feeCode}"`);
    if (!found) {
      console.log(`[attempt ${attempt}] Fee ${feeCode} not yet searchable via description endpoint`);
    }
    return found;
  }, { timeoutMs: 120000, intervalMs: 2000 });

  console.log(`Fee ${feeCode} found via description endpoint, now checking full fee list...`);

  await pollUntil(`fee ${feeCode} to appear in full fee list (UI endpoint)`, async (attempt) => {
    const fees = await fetchAllFees();
    const fee = (fees || []).find(f => f.code === feeCode);
    if (!fee) {
      console.log(`[attempt ${attempt}] Fee ${feeCode} not yet in full fee list`);
      return false;
    }
    const cv = fee.current_version;
    if (!cv || cv.status !== 'approved') {
      console.log(`[attempt ${attempt}] Fee ${feeCode} current_version not approved: ${cv && cv.status}`);
      return false;
    }
    const now = new Date();
    const validFrom = cv.valid_from ? new Date(cv.valid_from) : null;
    const validTo = cv.valid_to ? new Date(cv.valid_to) : null;
    const validNow = (!validFrom || validFrom <= now) && (!validTo || validTo >= now);
    if (!validNow) {
      console.log(`[attempt ${attempt}] Fee ${feeCode} not valid today: valid_from=${cv.valid_from}, valid_to=${cv.valid_to}`);
      return false;
    }
    console.log(`[attempt ${attempt}] Fee ${feeCode} visible to UI (approved, valid today)`);
    return true;
  }, { timeoutMs: 120000, intervalMs: 2000 });

  console.log(`Fee ${feeCode} confirmed in full fee list, returning to test...`);

  return feeCode;
}


async function deleteFee(feeCode) {
  const username = testConfig.TestFeeRegAdminUserName;
  const password = testConfig.TestFeeRegAdminPassword;
  const accessToken = await getIDAMToken(username, password);
  return fetch(`${feesRegisterApiUrl}/fees-register/fees/${feeCode}`, {
    method: 'DELETE',
    headers: {'Authorization': 'Bearer ' + accessToken}
  }).then(response => {
    if (response.status !== 204) {
      console.log(`Error deleting the test fee code, response: ${response.status}`);
    }
  }).catch(err => {
    console.log(err);
  });
}


module.exports = {
  bulkScanNormalCcd,
  bulkScanExceptionCcd,
  bulkScanCcdLinkedToException,
  createAPBAPayment,
  createAFailedPBAPayment,
  createACCDCaseForProbate,
  createACCDCaseForDivorce,
  createACCDCaseForPRL,
  getPaymentReferenceUsingCCDCaseNumber,
  getPaymentDetailsPBA,
  getPaymentReferenceUsingCCDCaseNumberForOverPayments,
  rollbackPaymentDateByCCDCaseNumber,
  getPaymentDetailsPBAForServiceStatus,
  getPaymentDetailsPBAForChargebackEvent,
  getEmailFromNotifyWithMaxRetries,
  createAServiceRequest,
  cancelServiceRequest,
  updateRefundStatusByRefundReference,
  updateRefundStatusByApprover,
  createAPBAPaymentForExistingCase,
  createAPBAPaymentForNumberOfFees,
  initiateCardPaymentForServiceRequest,
  initiateCardPaymentForCitizen,
  updateCardPaymentStatus,
  updatePaymentStatusWithPciPalCallbackResponse,
  bulkScanPaymentForExistingNormalCase,
  _private: {
    isRetryableRequestError,
    makeRequestWithRetry,
    paymentsFromLookup,
    pollUntil,
    validateIDAMTokenConfig,
    waitForPBAPaymentByCCDCaseNumber
  },
  createFee,
  submitFeeForReview,
  approveFee,
  createFeeVersion,
  searchForPayBubbleTestingFees,
  fetchAllFees,
  createInflationTestingFee,
  deleteFee
};
