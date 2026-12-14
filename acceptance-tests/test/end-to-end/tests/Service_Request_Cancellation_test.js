/* eslint-disable */
const apiUtils = require("../helpers/utils");
const testConfig = require("./config/CCPBConfig");
const CCPBATConstants = require("./CCPBAcceptanceTestConstants");
const miscUtils = require("../helpers/misc");
const assertionData = require("../fixture/data/refunds/assertion");
const bulkScanApiCalls = require("../helpers/utils");
const stringUtils = require("../helpers/string_utils");
const utils = require("../helpers/utils");
const stringUtil = require("../helpers/string_utils");

Feature('Service Request Cancellation tests');

Scenario('SR cancellation should have the correct calculations on the Case Transaction page and details captured in Service request details page',
  async ({ I, CaseSearch, CaseTransaction, ServiceRequests }) => {
    let totalAmount = '263.00';

    const ccdCaseNumber = await apiUtils.createACCDCaseForPRL();
    const serviceRequestDetails = await apiUtils.createAServiceRequest('ABA5', totalAmount, 'FEE0336', '5', 1, ccdCaseNumber, 'http://prl-cos-aat.service.core-compute-aat.internal/service-request-update');
    const serviceRequestReference = `${serviceRequestDetails.serviceRequestReference}`;
    console.log(`The value of the Service Request Reference : ${serviceRequestReference}`);
    await I.login(testConfig.TestPRLCaseWorkerUserName, testConfig.TestPRLCaseWorkerPassword);
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);

    // Verify service request cancellation details from Case Transactions page
    await CaseTransaction.validateCaseTransactionsDetails('0.00', '0', '0.00', totalAmount, '0.00');
    I.see('Not paid');
    I.see(serviceRequestReference);
    I.seeElement({ xpath: '//button[contains(text() , "Take telephony payment") and not(contains(@class, "button--enabled"))]' });
    await I.click('(//*[text()[contains(.,"Review")]])[1]');
    ServiceRequests.verifyServiceRequestNotPaidDetails('Not paid', serviceRequestReference, 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');
    await apiUtils.cancelServiceRequest(serviceRequestReference);
    I.refreshPage();

    // Verify service request cancellation details from Case Transactions page
    await CaseTransaction.validateCaseTransactionsDetails('0.00', '0', '0.00', '0.00', '0.00');
    I.see('Cancelled');
    I.see(serviceRequestReference);
    I.seeElement({ xpath: '//button[contains(text() , "Take telephony payment") and contains(@class, "button--disabled")]' });
    await I.click('(//*[text()[contains(.,"Review")]])[1]');
    ServiceRequests.verifyServiceRequestCancellationDetails('Cancelled', serviceRequestReference, 'Cancel SR Test', 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');

    // Verify service request cancellation details from Service Requests menu
    I.see('Service Requests');
    I.click('Service Requests');
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);
    ServiceRequests.verifyServiceRequestTabPage('Cancelled', serviceRequestReference, totalAmount, false);
    await I.click('(//*[text()[contains(.,"Review")]])[1]');
    ServiceRequests.verifyServiceRequestCancellationDetails('Cancelled', serviceRequestReference, 'Cancel SR Test', 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');
    await I.Logout();
    I.clearCookie();
  }).retry(CCPBATConstants.defaultNumberOfRetries).tag('@pipeline @nightly');

Scenario('Auto SR cancellation and other SRs details captured in Service request details page',
  async ({ I, CaseSearch, CaseTransaction, ServiceRequests }) => {
    let totalAmount = '263.00';

    const ccdCaseNumber = await apiUtils.createACCDCaseForPRL();
    const serviceRequestDetails1 = await apiUtils.createAServiceRequest('ABA5', totalAmount, 'FEE0336', '5', 1, ccdCaseNumber, 'http://prl-cos-aat.service.core-compute-aat.internal/service-request-update');
    const serviceRequestReference1 = `${serviceRequestDetails1.serviceRequestReference}`;
    console.log(`The value of the Service Request Reference : ${serviceRequestReference1}`);
    await apiUtils.cancelServiceRequest(serviceRequestReference1, true);
    await I.login(testConfig.TestPRLCaseWorkerUserName, testConfig.TestPRLCaseWorkerPassword);
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);

    // Verify service request cancellation details from Case Transactions page
    await CaseTransaction.validateCaseTransactionsDetails('0.00', '0', '0.00', '0.00', '0.00');
    I.see('Cancelled');
    I.see(serviceRequestReference1);
    I.seeElement({ xpath: '//button[contains(text() , "Take telephony payment") and contains(@class, "button--disabled")]' });
    await I.click({ xpath: '//td[contains(.,"Cancelled")]/following-sibling::td/a[.="Review"][1]' });
    ServiceRequests.verifyServiceRequestCancellationDetails('Cancelled', serviceRequestReference1, 'Auto-Cancelled by Service', 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');

    // Verify service request cancellation details from Service Requests menu
    I.see('Service Requests');
    I.click('Service Requests');
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);
    ServiceRequests.verifyServiceRequestTabPage('Cancelled', serviceRequestReference1, totalAmount, false);
    await I.click({ xpath: '//td[contains(.,"Cancelled")]/following-sibling::td/a[.="Review"][1]' });
    ServiceRequests.verifyServiceRequestCancellationDetails('Cancelled', serviceRequestReference1, 'Auto-Cancelled by Service', 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');

    // Create a new service request and verify the details from case transactions page
    const serviceRequestDetails2 = await apiUtils.createAServiceRequest('ABA5', totalAmount, 'FEE0336', '5', 1, ccdCaseNumber, 'http://prl-cos-aat.service.core-compute-aat.internal/service-request-update');
    const serviceRequestReference2 = `${serviceRequestDetails2.serviceRequestReference}`;
    I.refreshPage();
    await CaseTransaction.validateCaseTransactionsDetails('0.00', '0', '0.00', totalAmount, '0.00');
    I.see('Not paid');
    I.see(serviceRequestReference2);
    I.seeElement({ xpath: '//button[contains(text() , "Take telephony payment") and not(contains(@class, "button--enabled"))]' });
    await I.click({ xpath: '//td[contains(.,"Not paid")]/following-sibling::td/a[.="Review"][1]' });
    ServiceRequests.verifyServiceRequestNotPaidDetails('Not paid', serviceRequestReference2, 'Section 8 orders (section 10(1) or (2))', totalAmount);
    I.click('//a[.=\'Back\']');

    // Verify service request details from Service Requests menu
    I.see('Service Requests');
    I.click('Service Requests');
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);
    ServiceRequests.verifyServiceRequestTabPage('Not paid', serviceRequestReference2, totalAmount, true);
    I.click('//a[contains(.,\'Pay now\')]');
    I.wait(CCPBATConstants.twoSecondWaitTime);
    ServiceRequests.verifyPayFeePage(totalAmount, 'PBA0086304', 'Test Reference');
    I.wait(CCPBATConstants.twoSecondWaitTime);
    ServiceRequests.verifyConfirmedBanner('Payment successful');
    I.wait(CCPBATConstants.twoSecondWaitTime);
    ServiceRequests.verifyServiceRequestTabPage('Paid', serviceRequestReference2, totalAmount, false);

    await I.Logout();
    I.clearCookie();
  }).retry(CCPBATConstants.defaultNumberOfRetries).tag('@pipeline @nightly');

Scenario('Bulkscan payment should not be allocated to the existing cancelled SR but should be allocated to the new SR with upfront remission and refund created for the payment paid',
  async ({ I, CaseSearch, CaseTransaction, AddFees, FeesSummary, ConfirmAssociation, Remission, InitiateRefunds }) => {
    const totalAmount = '200.00';
    const feeAmount = '300.00';
    const remissionAmount = '100.00';
    const bulkScanPaymentMethod = 'cheque';
    const ccdCaseNumber = await utils.createACCDCaseForProbate();
    const ccdCaseNumberFormatted = stringUtils.getCcdCaseInFormat(ccdCaseNumber);

    const serviceRequestDetails = await apiUtils.createAServiceRequest('ABA6', totalAmount, 'FEE0219', '7', 1, ccdCaseNumber);
    const serviceRequestReference = `${serviceRequestDetails.serviceRequestReference}`;
    console.log(`The value of the Service Request Reference : ${serviceRequestReference}`);
    await apiUtils.cancelServiceRequest(serviceRequestReference, true);

    const dcnNumber = await apiUtils.bulkScanPaymentForExistingNormalCase('AA08', totalAmount, bulkScanPaymentMethod, ccdCaseNumber);

    await I.login(testConfig.TestProbateCaseWorkerUserName, testConfig.TestProbateCaseWorkerPassword);
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);
    await CaseTransaction.validateCaseTransactionsDetails('0.00', '1', '0.00', '0.00', '0.00');
    I.see('Cancelled');
    I.see(serviceRequestReference);
    I.seeElement({ xpath: '//button[contains(text() , "Take telephony payment") and contains(@class, "button--disabled")]' });

    // Bulkscan payment allocation
    I.waitForClickable({ xpath: '//button[contains(text() , "Allocate to new service request")]' });
    I.seeElement({ xpath: '//button[contains(text() , "Allocate to existing service request") and contains(@class, "button--disabled")]' });
    CaseTransaction.checkBulkCase(ccdCaseNumberFormatted, 'Case reference');
    CaseTransaction.checkUnallocatedPayments('1', dcnNumber, totalAmount, 'cheque');
    I.click('Create service request');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    await AddFees.addFeesAmount('300.00', 'family', 'probate_registry');
    FeesSummary.verifyFeeSummaryBulkScan(ccdCaseNumberFormatted, 'FEE0219', feeAmount, false);
    I.click('Return to the case');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    I.waitForClickable({ xpath: '//button[contains(text() , "Allocate to existing service request")]' });
    I.seeElement({ xpath: '//button[contains(text() , "Allocate to new service request") and contains(@class, "button--disabled")]' });
    CaseTransaction.allocateToExistingServiceRequest(feeAmount);
    FeesSummary.deductRemission();
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    Remission.processRemission('FEE0219', totalAmount);
    Remission.confirmProcessRemission();
    FeesSummary.verifyFeeSummaryAfterRemission('FEE0219', feeAmount, remissionAmount, totalAmount, true);
    FeesSummary.allocateBulkPayment();
    ConfirmAssociation.verifyConfirmAssociationFullPayment('FEE0219', '1', totalAmount, feeAmount);
    ConfirmAssociation.confirmPayment();
    I.wait(CCPBATConstants.tenSecondWaitTime);
    CaseTransaction.checkBulkCaseSuccessPayment(ccdCaseNumberFormatted, 'Case reference');
    CaseTransaction.checkIfBulkScanPaymentsAllocated(dcnNumber);
    await CaseTransaction.validateCaseTransactionsDetails(totalAmount, '0', remissionAmount, '0.00', '0.00');
    I.click('//td[contains(.,"Paid")]/following-sibling::td/a[.="Review"][1]');
    I.see('HWF-A1B-23C');
    I.see('FEE0219');
    I.see(`£${remissionAmount}`);
    I.click('Back');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    // refund - 200
    await I.click('(//*[text()[contains(.,"Review")]])[3]');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    const paymentRcReference = await I.grabTextFrom(CaseTransaction.locators.rc_reference);
    if (I.dontSeeElement('Issue refund')) {
      console.log('found disabled button');
      await apiUtils.rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber);
      I.click('Back');
      I.wait(CCPBATConstants.fiveSecondWaitTime);
      await I.click('(//*[text()[contains(.,"Review")]])[3]');
      I.wait(CCPBATConstants.fiveSecondWaitTime);
    }
    I.dontSeeElement('Add remission');
    I.dontSeeElement('Add refund');
    I.seeElement({ xpath: '//button[contains(text(), "Issue refund")]' });
    I.click('Issue refund');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    const reviewProcessRefundPageData = assertionData.reviewProcessRefundPageDataForFeeRefundSelection(paymentRcReference, 'Application for a grant of probate (Estate over 5000 GBP)', '£300.00', '£300.00', '200', '1', '£100.00');
    await InitiateRefunds.verifyProcessRefundPageForFeeRefundSelectionWithRemissionAmount(reviewProcessRefundPageData, ccdCaseNumber);
    I.click('Continue');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    const refundDropDownReason = 'Other - CoP';
    const reasonText = 'Auto test';
    await InitiateRefunds.verifyProcessRefundPageFromTheDropDownReasonsAndContinue(ccdCaseNumber, refundDropDownReason, reasonText);
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    I.click('//*[@id="contact-2"]');
    I.wait(CCPBATConstants.twoSecondWaitTime);
    I.click('//*[@id="address-postcode"]');
    const postcode = 'TW4 7EZ';
    I.fillField('//*[@id="address-postcode"]', postcode);
    I.wait(CCPBATConstants.twoSecondWaitTime);
    I.click('Find address');
    I.waitForElement('//*[@id="postcodeAddress"]', CCPBATConstants.tenSecondWaitTime);
    I.selectOption('//*[@id="postcodeAddress"]', '89, MARTINDALE ROAD, HOUNSLOW, TW4 7EZ');
    I.click('Continue');
    I.wait(CCPBATConstants.fiveSecondWaitTime);

    const checkYourAnswersDataBeforeSubmitRefund = assertionData.checkYourAnswersBeforeSubmitRefund(paymentRcReference, '£200.00', '', refundDropDownReason + '-' + reasonText, '£200.00', '', postcode, 'RefundWhenContacted');
    const refundNotificationPreviewDataBeforeRefundRequest = assertionData.refundNotificationPreviewData('', postcode, ccdCaseNumber, 'RF-****-****-****-****', '200', 'Other', bulkScanPaymentMethod);

    await InitiateRefunds.verifyCheckYourAnswersPageAndSubmitRefundForExactAmountPaidNonCashPartialOrFullRefunds(checkYourAnswersDataBeforeSubmitRefund, false, '', false, true, false, false, refundNotificationPreviewDataBeforeRefundRequest);
    await InitiateRefunds.verifyRefundSubmittedPage('200.00');

    // validate transaction page amounts
    await CaseTransaction.validateCaseTransactionsDetails(totalAmount, '0', remissionAmount, '0.00', '0.00');

    await I.Logout();
    I.clearCookie();
  }).retry(CCPBATConstants.defaultNumberOfRetries).tag('@pipeline @nightly');

Scenario('Remission and Refund calculation for a case remain unaffected after cancelling another SR for the same case',
  async ({ I, CaseSearch, CaseTransaction, AddFees, FeesSummary, ConfirmAssociation, Remission, InitiateRefunds }) => {
    const emailAddress = `${stringUtil.getTodayDateAndTimeInString()}refundspaybubbleft1@mailtest.gov.uk`;
    const totalAmount = '300.00';
    const feeAmount = '300.00';
    const remissionAmount= '100.00';
    const hwfReference= 'HWF-A1B-23C';

    const paymentDetails = await apiUtils.createAPBAPayment(feeAmount, 'FEE0219', '7', 1);
    const ccdCaseNumber = `${paymentDetails.ccdCaseNumber}`;
    const paymentRCRef = `${paymentDetails.paymentReference}`;

    await I.login(testConfig.TestRefundsRequestorUserName, testConfig.TestRefundsRequestorPassword);
    await miscUtils.multipleSearch(CaseSearch, I, ccdCaseNumber);
    await CaseTransaction.validateCaseTransactionsDetails(feeAmount, '0', '0.00', '0.00', '0.00');

    // Remission Refund
    await I.click('(//*[text()[contains(.,"Review")]])[2]');
    I.wait(CCPBATConstants.fiveSecondWaitTime);
    if (I.dontSeeElement('Issue refund')) {
      console.log('found disabled button');
      await apiUtils.rollbackPaymentDateByCCDCaseNumber(ccdCaseNumber);
      I.click('Back');
      I.wait(CCPBATConstants.fiveSecondWaitTime);
      await I.click('(//*[text()[contains(.,"Review")]])[2]');
      I.wait(CCPBATConstants.fiveSecondWaitTime);
    }
    I.waitForText('Add remission', 5);
    InitiateRefunds.verifyPaymentDetailsPage('Add remission');
    InitiateRefunds.verifyProcessRemissionHWFCodePage(ccdCaseNumber, hwfReference);
    InitiateRefunds.verifyProcessRemissionAmountPage(ccdCaseNumber, remissionAmount);
    const checkYourAnswersData = assertionData.checkYourAnswers(paymentRCRef, hwfReference, `£${remissionAmount}`, `£${feeAmount}`, `£${feeAmount}`, 'FEE0219', 'Application for a grant of probate (Estate over 5000 GBP)',
      emailAddress, '', 'SendRefund', `£${remissionAmount}`);
    InitiateRefunds.verifyCheckYourAnswersPageForAddRemission(checkYourAnswersData, false, false);
    InitiateRefunds.verifyRemissionSubmittedPage(true, remissionAmount);
    I.click('//*[@id="email"]');
    I.fillField('//*[@id="email"]', emailAddress);
    I.click('Continue');
    InitiateRefunds.verifyCheckYourAnswersPageForRemissionFinalSubmission(checkYourAnswersData, false, false);
    await InitiateRefunds.verifyRefundSubmittedPage(remissionAmount);
    I.wait(CCPBATConstants.fiveSecondWaitTime);

    await CaseTransaction.validateCaseTransactionsDetails(totalAmount, '0', remissionAmount, '0.00', remissionAmount);

    const serviceRequestDetails = await apiUtils.createAServiceRequest('ABA6', totalAmount, 'FEE0219', '7', 1, ccdCaseNumber);
    const serviceRequestReference = `${serviceRequestDetails.serviceRequestReference}`;
    await I.refreshPage();
    await CaseTransaction.validateCaseTransactionsDetails(totalAmount, '0', remissionAmount, totalAmount, '0.00');
    await apiUtils.cancelServiceRequest(serviceRequestReference, true);
    await I.refreshPage();
    await CaseTransaction.validateCaseTransactionsDetails(totalAmount, '0', remissionAmount, '0.00', '0.00');

  }).retry(CCPBATConstants.defaultNumberOfRetries).tag('@pipeline @nightly');





