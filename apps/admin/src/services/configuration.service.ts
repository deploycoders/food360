import { apiFetch } from "@/lib/api-client";
import type {
  BusinessProfile,
  ConfigurationImpactSummary,
  DaySchedule,
} from "@/types/settings";

interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
}

function unwrapResponse<T>(response: ApiResponse<T>): T {
  if (
    !response.success ||
    response.data === undefined ||
    response.data === null
  ) {
    throw new Error(
      response.error || "No se pudo completar la operación de configuración.",
    );
  }
  return response.data;
}

interface ApiRestaurantConfiguration {
  id: string;
  name: string;
  slug?: string;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  currency: string | null;
  timezone: string | null;
  logo_url: string | null;
  products_count?: number;
  active_orders_count?: number;
}

interface ApiRestaurantSchedule {
  id?: string;
  restaurant_id?: string;
  day_of_week: number;
  is_open: boolean;
  open_time: string | null;
  close_time: string | null;
  closes_next_day: boolean;
}

const DAYS: {
  day: DaySchedule["day"];
  label: string;
  dayOfWeek: number;
}[] = [
  { day: "monday", label: "Lunes", dayOfWeek: 1 },
  { day: "tuesday", label: "Martes", dayOfWeek: 2 },
  { day: "wednesday", label: "Miércoles", dayOfWeek: 3 },
  { day: "thursday", label: "Jueves", dayOfWeek: 4 },
  { day: "friday", label: "Viernes", dayOfWeek: 5 },
  { day: "saturday", label: "Sábado", dayOfWeek: 6 },
  { day: "sunday", label: "Domingo", dayOfWeek: 0 },
];

function mapProfile(data: ApiRestaurantConfiguration): BusinessProfile {
  return {
    name: data.name ?? "",
    legalName: data.legal_name ?? "",
    phone: data.phone ?? "",
    email: data.email ?? "",
    address: data.address ?? "",
    currency: data.currency ?? "",
    timezone: data.timezone ?? "",
    logoUrl: data.logo_url ?? undefined,
  };
}

function mapSchedules(rows: ApiRestaurantSchedule[]): DaySchedule[] {
  return DAYS.map((day) => {
    const row = rows.find((item) => item.day_of_week === day.dayOfWeek);

    return {
      day: day.day,
      label: day.label,
      isOpen: row?.is_open ?? false,
      openTime: row?.open_time?.slice(0, 5) ?? "09:00",
      closeTime: row?.close_time?.slice(0, 5) ?? "18:00",
      closesNextDay: row?.closes_next_day ?? false,
    };
  });
}

export const configurationService = {
  async getProfileWithImpact(): Promise<{
    profile: BusinessProfile;
    impact: ConfigurationImpactSummary;
  }> {
    const response =
      await apiFetch<ApiResponse<ApiRestaurantConfiguration>>("/configuration");
    const data = unwrapResponse(response);

    return {
      profile: mapProfile(data),
      impact: {
        productsCount: Number(data.products_count ?? 0),
        activeOrdersCount: Number(data.active_orders_count ?? 0),
      },
    };
  },

  async getProfile(): Promise<BusinessProfile> {
    const result = await this.getProfileWithImpact();
    return result.profile;
  },

  async updateProfile(profile: BusinessProfile): Promise<BusinessProfile> {
    const payload: Record<string, string | null> = {
      name: profile.name.trim(),
      legal_name: profile.legalName.trim() || null,
      phone: profile.phone.trim() || null,
      email: profile.email.trim() || null,
      address: profile.address.trim() || null,
    };

    // No enviamos una moneda o zona horaria vacía.
    // Así no sobrescribimos accidentalmente una configuración existente.
    if (profile.currency.trim()) {
      payload.currency = profile.currency;
    }

    if (profile.timezone.trim()) {
      payload.timezone = profile.timezone;
    }

    const response = await apiFetch<ApiResponse<ApiRestaurantConfiguration>>(
      "/configuration",
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );

    return mapProfile(unwrapResponse(response));
  },

  async getSchedules(): Promise<DaySchedule[]> {
    const response = await apiFetch<ApiResponse<ApiRestaurantSchedule[]>>(
      "/configuration/schedule",
    );

    return mapSchedules(unwrapResponse(response) ?? []);
  },

  async updateSchedules(schedules: DaySchedule[]): Promise<DaySchedule[]> {
    if (schedules.length !== DAYS.length) {
      throw new Error(
        "Debes configurar exactamente los siete días de la semana.",
      );
    }
    const schedulesByDay = new Map(
      schedules.map((schedule) => [schedule.day, schedule]),
    );
    if (
      schedulesByDay.size !== DAYS.length ||
      DAYS.some(({ day }) => !schedulesByDay.has(day))
    ) {
      throw new Error(
        "La configuración debe contener una sola entrada para cada día.",
      );
    }

    const days: ApiRestaurantSchedule[] = DAYS.map((day) => {
      const schedule = schedulesByDay.get(day.day)!;
      const isOpen = schedule.isOpen;

      return {
        day_of_week: day.dayOfWeek,
        is_open: isOpen,
        open_time: isOpen ? schedule.openTime : null,
        close_time: isOpen ? schedule.closeTime : null,
        closes_next_day:
          isOpen &&
          (schedule.closesNextDay ?? schedule.closeTime <= schedule.openTime),
      };
    });

    const response = await apiFetch<ApiResponse<ApiRestaurantSchedule[]>>(
      "/configuration/schedule",
      {
        method: "PUT",
        body: JSON.stringify({ days }),
      },
    );

    return mapSchedules(unwrapResponse(response) ?? []);
  },

  async uploadRestaurantLogo(file: File): Promise<string> {
    const formData = new FormData();
    formData.append("file", file);

    const response = await apiFetch<ApiResponse<{ logo_url: string }>>(
      "/configuration/logo",
      {
        method: "POST",
        body: formData,
      },
    );

    return unwrapResponse(response).logo_url;
  },

  async deleteRestaurantLogo(): Promise<void> {
    const response = await apiFetch<ApiResponse<{ logo_url: null }>>(
      "/configuration/logo",
      {
        method: "DELETE",
      },
    );

    unwrapResponse(response);
  },
};
