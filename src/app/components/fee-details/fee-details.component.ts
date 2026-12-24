import {IVersion} from './../../../../projects/fee-register-search/src/lib/interfaces/IVersion';
import {Component, EventEmitter, Input, OnChanges, OnInit, Output} from '@angular/core';
import {IFee} from '../../../../projects/fee-register-search/src/lib/interfaces';
import {AbstractControl, FormBuilder, FormControl, FormGroup, ValidationErrors, Validators} from '@angular/forms';

@Component({
  selector: 'app-fee-details',
  standalone: false,
  templateUrl: './fee-details.component.html',
  styleUrls: ['./fee-details.component.scss']
})
export class FeeDetailsComponent implements OnInit, OnChanges {
  selectedFeeVersion: IVersion;
  validOldVersionArray: IVersion[] = [];
  @Input() fee: any;
  @Output() submitFeeVolumeEvent: EventEmitter<{ volumeAmount: number, selectedVersionEmit: IVersion,
    isDiscontinuedFeeAvailable: boolean }> = new EventEmitter();
  @Output() restartSearchEvent: EventEmitter<IFee> = new EventEmitter();

  feeDetailFormGroup: FormGroup;
  showValidationErrorSummary = false;

  feeVolumeControl: FormControl;
  feeAmountFormControl: FormControl;
  calculatedAmountFormControl: FormControl;

  constructor(
    private formBuilder: FormBuilder
  ) {
  }

  ngOnChanges() {
    this.validOldVersionArray = this.validOldFeesVersions(this.fee);
    this.feeDetailFormGroup?.get('feeOrVolumeControl')?.updateValueAndValidity({ emitEvent: false });
  }
  ngOnInit() {
    this.feeDetailFormGroup = this.formBuilder.group({
      feeOrVolumeControl: new FormControl(
        { value: 1, disabled: false },
        [this.validateFeeOrVolumeControl.bind(this)]
      ),
      feeAmountFormControl: new FormControl({ value: '0', disabled: false })
    });
  }

  goBack() {
    this.restartSearchEvent.emit();
  }

  submitVolume() {
    const feeOrVolumeControl = this.feeDetailFormGroup.get('feeOrVolumeControl');
    if (this.hasCopyCountInput() && feeOrVolumeControl.invalid) {
      this.showValidationErrorSummary = true;
      feeOrVolumeControl.markAsTouched();
      return;
    }
    this.showValidationErrorSummary = false;

    if (this.fee.current_version !== undefined && this.fee.current_version.flat_amount !== undefined && this.fee.fee_type === 'banded') {
      this.fee.current_version.flat_amount.amount = this.feeDetailFormGroup.get('feeAmountFormControl').value;

      if (this.selectedFeeVersion != null) {
        this.selectedFeeVersion.flat_amount.amount = this.feeDetailFormGroup.get('feeAmountFormControl').value;
      }
    }

    if (this.fee.current_version === undefined
        && this.fee.fee_versions.length > 0
        && this.validOldVersionArray.length === 1) {
        this.selectedFeeVersion = this.validOldVersionArray[0];
    }

    this.submitFeeVolumeEvent.emit({
      volumeAmount: this.feeDetailFormGroup.get('feeOrVolumeControl').value, selectedVersionEmit: this.selectedFeeVersion,
      isDiscontinuedFeeAvailable: this.getDiscontinuedFeeAvailable()
    });
  }

  hasCopyCountInput(): boolean {
    const currentVersion = this.fee.current_version;
    return (!currentVersion && this.validOldVersionArray.length === 1)
      || !!(currentVersion && (currentVersion.volume_amount || (currentVersion.flat_amount && this.fee.fee_type === 'banded')));
  }

  private validateFeeOrVolumeControl(control: AbstractControl): ValidationErrors | null {
    if (!this.hasCopyCountInput()) {
      return null;
    }

    return Validators.required(control) ?? Validators.min(1)(control);
  }

  getDiscontinuedFeeAvailable(): boolean {
    return this.validOldVersionArray.length > 0 && (!this.fee.current_version || this.fee.current_version);
  }

  getSelectedFeesVersion(currentSelectedFeeVersion: IVersion) {
    this.selectedFeeVersion = currentSelectedFeeVersion;
  }

  validOldFeesVersions(feesObject: any) {
    const validOldFeeVersionArray = new Array();
    if ((feesObject.current_version !== undefined && feesObject.fee_versions.length > 1)
    || (feesObject.current_version === undefined && feesObject.fee_versions.length > 0)) {
      /* sort based on valid from */
      feesObject.fee_versions = feesObject.fee_versions.
        filter(feesVersion => feesVersion.status === 'approved')
        .sort((a, b) => {
          return <any>new Date(b.valid_from) - <any>new Date(a.valid_from);
        });

      feesObject.fee_versions.forEach((value, i) => {
        if (i !== 0) {
          // if amount is diffrent then only consider it for push need to confirm that as well
          if (this.getAmountFromFeeVersion(value) === this.getAmountFromFeeVersion(feesObject.fee_versions[i - 1])) {
            return;
          }
          //  set valid to date if not present for fee version from previous version
          if (value.valid_to === null) {
            const oldFeeVersionPreviousIndex = validOldFeeVersionArray.length - 1;
            const new_valid_to = new Date(validOldFeeVersionArray[oldFeeVersionPreviousIndex].valid_from);
            new_valid_to.setDate(new_valid_to.getDate() - 1);
            value.valid_to = new_valid_to.toDateString();
          }
        }

        if (feesObject.current_version === undefined && feesObject.fee_versions.length === 1) {
          //  set valid to date if not present for fee version from previous version
          if (value.valid_to === null) {
            const new_valid_to = new Date(feesObject.fee_versions.valid_from);
            new_valid_to.setDate(new_valid_to.getDate() - 1);
            value.valid_to = new_valid_to.toDateString();
          }
        }

        validOldFeeVersionArray.push(value);
      });
    }


    if ((feesObject.current_version !== undefined && validOldFeeVersionArray.length > 1)
    || (feesObject.current_version === undefined && validOldFeeVersionArray.length > 0)) {
      this.validOldVersionArray = validOldFeeVersionArray.filter(feesVersion => this.getValidFeeVersionsBasedOnDate(feesVersion));

      if (feesObject.current_version === undefined) {
        return this.validOldVersionArray;
      }
      return this.removeCurrentFeeFromFeeversion(this.validOldVersionArray, feesObject.current_version);
    }
    return this.validOldVersionArray = [];
  }
  removeCurrentFeeFromFeeversion(validOldFeeVersionArray, currentVersion) {
    return validOldFeeVersionArray.filter(feesVersion => {

      if (JSON.stringify(feesVersion) === JSON.stringify(currentVersion)) {
        return false;
      }
      return true;
    });
  }
  getValidFeeVersionsBasedOnDate(feeVersion: IVersion) {
    const feesLimitDate = new Date();
    /* Check valid fees till 6 months  */
    feesLimitDate.setMonth(feesLimitDate.getMonth() - 6);

    const vaidFrom = feeVersion.valid_from;
    const valid_to = feeVersion.valid_to;

    if ((vaidFrom != null && <any>new Date(vaidFrom) > feesLimitDate) ||
      (valid_to != null && <any>new Date(valid_to) > feesLimitDate)) {
      return true;
    }
    return false;
  }

  getAmountFromFeeVersion(feeVersion: any) {
    if (feeVersion['volume_amount'] != null) {
      return feeVersion['volume_amount'].amount;
    } else if (feeVersion['flat_amount'] != null) {
      return feeVersion['flat_amount'].amount;
    } else if (feeVersion['percentage_amount'] != null) {
      return feeVersion['percentage_amount'].percentage;
    }
  }
}
