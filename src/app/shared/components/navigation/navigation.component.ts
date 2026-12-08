import { AfterViewInit, Component, ElementRef, Input } from '@angular/core';
import { PRIMARY_OUTLET, Router } from '@angular/router';
import { createAll, ServiceNavigation } from 'govuk-frontend';

@Component({
  selector: 'app-navigation',
  standalone: false,
  templateUrl: './navigation.component.html',
  styleUrls: ['./navigation.component.scss']
})
export class NavigationComponent implements AfterViewInit {
  @Input() isBulkscanningEnable: boolean;

  constructor(
    private readonly elementRef: ElementRef<HTMLElement>,
    private readonly router: Router
  ) { }

  ngAfterViewInit() {
    createAll(ServiceNavigation, undefined, {
      scope: this.elementRef.nativeElement,
      onError(error) {
        throw error;
      }
    });
  }

  get activeSection(): string | undefined {
    const { root, queryParams } = this.router.lastSuccessfulNavigation?.finalUrl ??
      this.router.parseUrl(this.router.url);
    const [section, detail] = root.children[PRIMARY_OUTLET]?.segments ?? [];

    if (section?.path !== 'payment-history' || !detail) {
      return section?.path;
    }

    if (detail.path === 'view' && queryParams['view'] === 'reports') {
      return 'reports';
    }

    if (queryParams['servicerequest'] === 'true') {
      return 'service-requests';
    }

    // Case Transaction and Payment history share the case-detail route.
    return queryParams['takePayment'] === 'true' ? 'ccd-search' : 'payment-history';
  }
}
