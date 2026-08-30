/**
 * Money is integer pence everywhere inside the engine. Floats only appear at
 * the boundary, when an amount is written into the `Entitlement` output.
 */

export function poundsFromPence(pence: number): number {
  if (!Number.isInteger(pence)) throw new Error(`Pence must be an integer: ${pence}`);
  return Math.round(pence) / 100;
}

export function formatGbp(pounds: number): string {
  return `£${pounds.toFixed(2)}`;
}

export function formatPence(pence: number): string {
  return formatGbp(poundsFromPence(pence));
}
