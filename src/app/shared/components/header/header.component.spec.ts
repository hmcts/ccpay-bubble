import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';

import { HeaderComponent } from './header.component';

describe('HeaderComponent', () => {
  let component: HeaderComponent;
  let fixture: ComponentFixture<HeaderComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ HeaderComponent ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(HeaderComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should show the Logout link to the right of the date and pipe separator', () => {
    const header: HTMLElement = fixture.nativeElement;
    const separator = header.querySelector('header time')?.nextElementSibling;
    const logoutLink = separator?.nextElementSibling;

    expect(separator?.textContent?.trim()).toBe('|');
    expect(separator?.getAttribute('aria-hidden')).toBe('true');
    expect(logoutLink?.matches('a[href="/logout"]')).toBeTrue();
    expect(logoutLink?.textContent?.trim()).toBe('Logout');
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
