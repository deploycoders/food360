export interface BusinessProfile {
  name: string;
  legalName: string;
  phone: string;
  email: string;
  address: string;
  currency: string;
  timezone: string;
  logoUrl?: string;
}

export interface ConfigurationImpactSummary {
  productsCount: number;
  activeOrdersCount: number;
}

export interface DaySchedule {
  day: string;
  label: string;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  closesNextDay?: boolean;
}
