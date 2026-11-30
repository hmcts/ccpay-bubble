import { Component } from '@angular/core';
import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { NavigationComponent } from './navigation.component';

@Component({ template: '' })
class TestPageComponent {}

describe('NavigationComponent', () => {
  let component: NavigationComponent;
  let fixture: ComponentFixture<NavigationComponent>;
  let mediaQuery: { matches: boolean; addEventListener: jasmine.Spy };
  let originalBreakpoint: string;
  let frontendSupported: boolean;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ NavigationComponent ],
      providers: [provideRouter([
        { path: '', pathMatch: 'full', redirectTo: 'ccd-search' },
        { path: '**', component: TestPageComponent }
      ])]
    }).compileComponents();
  }));

  beforeEach(() => {
    originalBreakpoint = document.documentElement.style.getPropertyValue('--govuk-breakpoint-tablet');
    frontendSupported = document.body.classList.contains('govuk-frontend-supported');
    document.documentElement.style.setProperty('--govuk-breakpoint-tablet', '40.0625rem');
    document.body.classList.add('govuk-frontend-supported');
    mediaQuery = { matches: true, addEventListener: jasmine.createSpy('addEventListener') };
    spyOn(window, 'matchMedia').and.returnValue(mediaQuery as unknown as MediaQueryList);

    fixture = TestBed.createComponent(NavigationComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    fixture.detectChanges();
    expect(component).toBeTruthy();
  });

  describe('active section', () => {
    beforeEach(() => {
      component.isBulkscanningEnable = true;
      fixture.detectChanges();
    });

    async function navigateTo(url: string) {
      await TestBed.inject(Router).navigateByUrl(url);
      fixture.detectChanges();
    }

    function expectActiveLink(id: string) {
      const navigation: HTMLElement = fixture.nativeElement;
      const activeLinks = navigation.querySelectorAll('.govuk-service-navigation__item--active > a');
      const currentLinks = navigation.querySelectorAll('a[aria-current]');

      expect(Array.from(activeLinks, link => link.id)).toEqual([id]);
      expect(Array.from(currentLinks)).toEqual(Array.from(activeLinks));
      expect(currentLinks[0]?.getAttribute('aria-current')).toBe('true');
      expect(currentLinks[0]?.querySelector('strong.govuk-service-navigation__active-fallback')).toBeTruthy();
    }

    it('should mark Case Transaction after the root redirect', async () => {
      await navigateTo('/');
      expectActiveLink('ccd-search-link');
    });

    it('should mark Payment history on its search page', async () => {
      await navigateTo('/payment-history?takePayment=false&servicerequest=false');
      expectActiveLink('ccd-payment-link');
    });

    it('should switch the active item from Payment history to Service Requests', async () => {
      await navigateTo('/payment-history?takePayment=false&servicerequest=false');
      await navigateTo('/service-requests?takePayment=false&servicerequest=true');
      expectActiveLink('service-requests-link');
    });

    it('should mark Reports on the reports page', async () => {
      await navigateTo('/payment-history/view?view=reports');
      expectActiveLink('reports-link');
    });

    it('should mark Case Transaction on a case detail page with takePayment enabled', async () => {
      await navigateTo('/payment-history/123?view=case-transactions&takePayment=true');
      expectActiveLink('ccd-search-link');
    });

    it('should mark Service Requests on a case detail page with servicerequest enabled', async () => {
      await navigateTo('/payment-history/123?view=case-transactions&servicerequest=true');
      expectActiveLink('service-requests-link');
    });

    it('should mark Payment history on a case detail page without either flag', async () => {
      await navigateTo('/payment-history/123?view=case-transactions');
      expectActiveLink('ccd-payment-link');
    });

    it('should clear the active item when navigating to the cookies page', async () => {
      await navigateTo('/payment-history?takePayment=false&servicerequest=false');
      expectActiveLink('ccd-payment-link');

      await navigateTo('/cookies');
      const navigation: HTMLElement = fixture.nativeElement;
      expect(navigation.querySelectorAll('.govuk-service-navigation__item--active')).toHaveSize(0);
      expect(navigation.querySelectorAll('a[aria-current]')).toHaveSize(0);
    });
  });

  it('should update Reports when the bulk scanning feature flag changes', () => {
    component.isBulkscanningEnable = false;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#reports-link')).toBeNull();

    component.isBulkscanningEnable = true;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#reports-link').getAttribute('href'))
      .toBe('/payment-history/view?view=reports');

    component.isBulkscanningEnable = false;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#reports-link')).toBeNull();
  });

  it('should expand and collapse the mobile menu', () => {
    mediaQuery.matches = false;
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    const menu: HTMLUListElement = fixture.nativeElement.querySelector('#service-navigation');

    expect(button.hidden).toBeFalse();
    expect(button.hasAttribute('aria-hidden')).toBeFalse();
    expect(button.getAttribute('aria-controls')).toBe(menu.id);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(menu.hidden).toBeTrue();

    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(menu.hidden).toBeFalse();

    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(menu.hidden).toBeTrue();
  });

  it('should show the navigation when resized from mobile to desktop', () => {
    mediaQuery.matches = false;
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    const menu: HTMLUListElement = fixture.nativeElement.querySelector('#service-navigation');

    mediaQuery.matches = true;
    mediaQuery.addEventListener.calls.mostRecent().args[1]();

    expect(menu.hidden).toBeFalse();
    expect(button.hidden).toBeTrue();
    expect(button.getAttribute('aria-hidden')).toBe('true');
  });

  afterEach(() => {
    fixture.destroy();
    if (originalBreakpoint) {
      document.documentElement.style.setProperty('--govuk-breakpoint-tablet', originalBreakpoint);
    } else {
      document.documentElement.style.removeProperty('--govuk-breakpoint-tablet');
    }
    if (!frontendSupported) {
      document.body.classList.remove('govuk-frontend-supported');
    }
    TestBed.resetTestingModule();
  });
});
