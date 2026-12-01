import { createContext, useContext } from "react";
import type { BookingLook } from "../features/site-look";

export const DocumentData = createContext<{ status: number; payload: unknown; renderInstant?: string; bookingLook?: BookingLook }>({ status: 200, payload: null });
export function useDocumentData<T>() { return useContext(DocumentData).payload as T | undefined; }
export function useBookingLook() { return useContext(DocumentData).bookingLook; }

export function useDocumentInstant() {
  const instant = useContext(DocumentData).renderInstant;
  if (!instant) throw new Error("Document render instant is missing");
  return instant;
}
