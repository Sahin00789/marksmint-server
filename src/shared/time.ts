export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function isExpired(date: Date | null | undefined, reference: Date = new Date()): boolean {
  if (!date) return true;
  return date.getTime() <= reference.getTime();
}

