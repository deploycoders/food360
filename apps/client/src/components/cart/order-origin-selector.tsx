"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";

import {
  CalendarClock,
  CalendarDays,
  Check,
  Clock3,
  MapPin,
  ShoppingBag,
  Truck,
  Utensils,
} from "lucide-react";

import type { OrderOrigin } from "@/types";

import {
  getAvailableScheduleDates,
  getAvailableScheduleTimes,
  type RestaurantSchedule,
} from "@/lib/restaurant-schedule";

interface OrderOriginSelectorProps {
  origin: OrderOrigin;
  tableNumber: number | null;
  tablePublicCode: string | null;

  scheduledForLocal: string | null;

  restaurantTimezone: string | null;
  schedules: RestaurantSchedule[];

  isScheduleLoading: boolean;
  scheduleError: string | null;
  scheduleValidationMessage: string | null;
  deliveryAddress: string;
  deliveryInstructions: string;

  onChange: (origin: Exclude<OrderOrigin, "UNKNOWN">) => void;
  onScheduledForLocalChange: (value: string | null) => void;
  onDeliveryDetailsChange: (address: string, instructions: string) => void;
}

const orderOptions = [
  {
    value: "DINE_IN",
    label: "Consumir en el local",
    description:
      "Programa tu llegada al restaurante. No implica reservar una mesa.",
    icon: Utensils,
  },
  {
    value: "TAKEAWAY",
    label: "Para retirar",
    description: "Recoge tu pedido directamente en el restaurante.",
    icon: ShoppingBag,
  },
  {
    value: "DELIVERY",
    label: "A domicilio",
    description: "Recibe tu pedido mediante el servicio de entrega.",
    icon: Truck,
  },
] as const;

export default function OrderOriginSelector({
  origin,
  tableNumber,
  tablePublicCode,
  scheduledForLocal,
  restaurantTimezone,
  schedules,
  isScheduleLoading,
  scheduleError,
  scheduleValidationMessage,
  deliveryAddress,
  deliveryInstructions,
  onChange,
  onScheduledForLocalChange,
  onDeliveryDetailsChange,
}: OrderOriginSelectorProps) {
  const shouldReduceMotion = useReducedMotion();

  const isQrDineIn = origin === "DINE_IN" && Boolean(tablePublicCode);
  const isScheduledDineIn = origin === "DINE_IN" && !tablePublicCode;
  const [selectedDateDraft, setSelectedDateDraft] = useState("");
  const selectedDate = scheduledForLocal?.slice(0, 10) || selectedDateDraft;
  const availableDates = restaurantTimezone
    ? getAvailableScheduleDates(restaurantTimezone, schedules)
    : [];
  const availableTimes = restaurantTimezone && selectedDate
    ? getAvailableScheduleTimes(selectedDate, restaurantTimezone, schedules)
    : [];

  return (
    <section
      aria-labelledby="order-origin-heading"
      className="rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-4 sm:p-5"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-(--color-text-subtle)">
            Modalidad
          </p>

          <h2
            id="order-origin-heading"
            className="mt-1 font-editorial-serif text-lg font-medium text-(--color-text-primary)"
          >
            ¿Cómo deseas recibir tu pedido?
          </h2>

          <p className="mt-1 text-xs leading-relaxed text-(--color-text-muted)">
            Selecciona la opción que mejor se adapte a ti.
          </p>
        </div>

        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-(--color-bg-subtle) text-(--color-text-muted)">
          <MapPin size={17} strokeWidth={1.7} />
        </div>
      </div>

      {isQrDineIn ? (
        <div className="flex items-center gap-3 rounded-lg border border-(--color-accent-terracotta)/40 bg-(--color-accent-terracotta)/10 p-3.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-(--color-accent-terracotta) text-white">
            <Utensils size={18} />
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-(--color-text-primary)">
              Consumo en el establecimiento
            </p>

            <p className="mt-1 text-xs text-(--color-text-muted)">
              {tableNumber !== null
                ? `Pedido asociado a la mesa ${tableNumber}.`
                : "Pedido asociado a tu mesa mediante QR."}
            </p>
          </div>

          <Check
            size={17}
            className="shrink-0 text-(--color-accent-terracotta)"
          />
        </div>
      ) : (
        <>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {orderOptions.map((option) => {
              const isSelected = origin === option.value;
              const Icon = option.icon;

              return (
                <motion.button
                  key={option.value}
                  type="button"
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.985 }}
                  onClick={() => onChange(option.value)}
                  aria-pressed={isSelected}
                  className={`relative flex min-h-25 items-start gap-3 rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta) ${
                    isSelected
                      ? "border-(--color-accent-terracotta) bg-(--color-accent-terracotta)/10"
                      : "border-(--color-border) bg-(--color-bg-base) hover:border-(--color-border-dark)"
                  }`}
                >
                  <div
                    className={`flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      isSelected
                        ? "bg-(--color-accent-terracotta) text-white"
                        : "bg-(--color-bg-subtle) text-(--color-text-muted)"
                    }`}
                  >
                    <Icon size={18} strokeWidth={1.7} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-(--color-text-primary)">
                      {option.label}
                    </p>

                    <p className="mt-1 text-[11px] leading-relaxed text-(--color-text-muted)">
                      {option.description}
                    </p>
                  </div>

                  {isSelected && (
                    <Check
                      size={15}
                      className="absolute right-2.5 top-2.5 text-(--color-accent-terracotta)"
                    />
                  )}
                </motion.button>
              );
            })}
          </div>

          {isScheduledDineIn && (
            <div className="mt-4 rounded-lg border border-(--color-border) bg-(--color-bg-base) p-3.5">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-(--color-bg-subtle) text-(--color-accent-terracotta)">
                  <CalendarClock size={18} strokeWidth={1.7} />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-(--color-text-primary)">
                    ¿A qué hora llegarás?
                  </p>

                  <p className="mt-1 text-xs leading-relaxed text-(--color-text-muted)">
                    Indica cuándo planeas llegar para que el restaurante pueda
                    preparar tu pedido.
                  </p>
                </div>
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs font-medium text-(--color-text-primary)">Elige una fecha</p>
                {availableDates.length ? (
                  <div className="flex gap-2 overflow-x-auto pb-2" aria-label="Fechas disponibles">
                    {availableDates.map((date) => {
                      const selected = date.value === selectedDate;
                      return (
                        <motion.button
                          key={date.value}
                          type="button"
                          whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
                          aria-pressed={selected}
                          onClick={() => {
                            setSelectedDateDraft(date.value);
                            onScheduledForLocalChange(null);
                          }}
                          className={`flex min-w-17 flex-col items-center rounded-lg border px-3 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta) ${selected ? "border-(--color-accent-terracotta) bg-(--color-accent-terracotta)/10 text-(--color-text-primary)" : "border-(--color-border) bg-(--color-bg-surface) text-(--color-text-muted) hover:border-(--color-border-dark)"}`}
                        >
                          <span className="text-[10px] font-medium capitalize">{date.isToday ? "Hoy" : date.weekday}</span>
                          <span className="mt-1 text-xs font-semibold capitalize">{date.label}</span>
                        </motion.button>
                      );
                    })}
                  </div>
                ) : !isScheduleLoading && !scheduleError ? (
                  <p className="rounded-lg border border-dashed border-(--color-border) p-3 text-xs text-(--color-text-muted)">El restaurante no tiene horarios futuros configurados en los próximos 14 días.</p>
                ) : null}
              </div>

              {selectedDate && (
                <div className="mt-3" aria-describedby="scheduled-for-help scheduled-for-error">
                  <p className="mb-2 text-xs font-medium text-(--color-text-primary)">Elige una hora</p>
                  {availableTimes.length ? (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Horarios disponibles">
                      {availableTimes.map((time) => {
                        const value = `${selectedDate}T${time}`;
                        const selected = scheduledForLocal === value;
                        return (
                          <motion.button
                            key={time}
                            type="button"
                            whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
                            aria-pressed={selected}
                            onClick={() => onScheduledForLocalChange(value)}
                            className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta) ${selected ? "border-(--color-accent-terracotta) bg-(--color-accent-terracotta)/10 text-(--color-text-primary)" : "border-(--color-border) bg-(--color-bg-surface) text-(--color-text-muted) hover:border-(--color-border-dark)"}`}
                          >
                            <Clock3 size={13} />{time}
                          </motion.button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-(--color-text-muted)">No quedan horarios futuros para esta fecha.</p>
                  )}
                </div>
              )}

              <div
                id="scheduled-for-help"
                className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-(--color-text-muted)"
              >
                  <CalendarDays size={12} className="mt-0.5 shrink-0" />

                <p>
                  {isScheduleLoading
                    ? "Consultando los horarios del restaurante..."
                    : restaurantTimezone
                      ? `Horarios permitidos según la jornada del restaurante (${restaurantTimezone}); no representan una reserva ni garantizan una mesa.`
                      : "No se pudo determinar la zona horaria del restaurante."}
                </p>
              </div>

              {scheduleError && (
                <p
                  id="scheduled-for-error"
                  role="alert"
                  className="mt-2 text-xs leading-relaxed text-(--color-accent-terracotta)"
                >
                  {scheduleError}
                </p>
              )}

              {!scheduleError && scheduleValidationMessage && (
                <p
                  id="scheduled-for-error"
                  role="alert"
                  className="mt-2 text-xs leading-relaxed text-(--color-accent-terracotta)"
                >
                  {scheduleValidationMessage}
                </p>
              )}

              {!scheduleError &&
                !scheduleValidationMessage &&
                scheduledForLocal && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-(--color-forest)">
                    <Check size={13} />
                    Horario válido según la jornada del restaurante.
                  </p>
                )}
            </div>
          )}

          {origin === "DELIVERY" && (
            <div className="mt-4 space-y-3 rounded-lg border border-(--color-border) bg-(--color-bg-base) p-3.5">
              <div>
                <label htmlFor="delivery-address" className="mb-2 block text-xs font-medium text-(--color-text-primary)">
                  Dirección de entrega <span aria-hidden="true">*</span>
                </label>
                <textarea
                  id="delivery-address"
                  value={deliveryAddress}
                  maxLength={500}
                  required
                  rows={3}
                  onChange={(event) => onDeliveryDetailsChange(event.target.value, deliveryInstructions)}
                  placeholder="Calle, edificio o casa, zona y ciudad"
                  className="w-full resize-y rounded-lg border border-(--color-border) bg-(--color-bg-surface) px-3 py-2.5 text-sm text-(--color-text-primary) outline-none focus:border-(--color-accent-terracotta) focus:ring-2 focus:ring-(--color-accent-terracotta)/15"
                />
              </div>
              <div>
                <label htmlFor="delivery-instructions" className="mb-2 block text-xs font-medium text-(--color-text-primary)">
                  Referencia o instrucciones <span className="font-normal text-(--color-text-muted)">(opcional)</span>
                </label>
                <textarea
                  id="delivery-instructions"
                  value={deliveryInstructions}
                  maxLength={500}
                  rows={2}
                  onChange={(event) => onDeliveryDetailsChange(deliveryAddress, event.target.value)}
                  placeholder="Punto de referencia, indicaciones para llegar…"
                  className="w-full resize-y rounded-lg border border-(--color-border) bg-(--color-bg-surface) px-3 py-2.5 text-sm text-(--color-text-primary) outline-none focus:border-(--color-accent-terracotta) focus:ring-2 focus:ring-(--color-accent-terracotta)/15"
                />
              </div>
            </div>
          )}
        </>
      )}

      {!isQrDineIn && origin === "UNKNOWN" && (
        <p className="mt-3 text-[11px] text-(--color-text-muted)">
          Selecciona una modalidad para continuar con tu pedido.
        </p>
      )}

      {schedules.length === 0 &&
        !isScheduleLoading &&
        !scheduleError &&
        isScheduledDineIn && (
          <p className="mt-2 text-[11px] text-(--color-text-muted)">
            No hay horarios disponibles para consultar.
          </p>
        )}
    </section>
  );
}
