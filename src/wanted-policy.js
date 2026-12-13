// Arcade wanted rules only; no rendering, physics or world changes.
export const POLICE_CAR_LIMIT = 2;
export const POLICE_OFFICER_LIMIT = 2;
export const ESCAPE_SECONDS = 15;
export const ESCAPE_CASH_PER_STAR = 500;
export const IMPACT_CRIME_COOLDOWN = 1.5;
export function impactCrimeTier(relativeSpeed, playerSpeed = relativeSpeed) {
  if (![relativeSpeed, playerSpeed].every(Number.isFinite)) return 0;
  const speed = Math.min(relativeSpeed, playerSpeed);
  return speed < 12 ? 0 : Math.min(5, 1 + Math.floor((speed - 12) / 12));
}
export function escapeCash(peakStars) {
  return Math.max(0, Math.min(5, Math.floor(Number(peakStars) || 0))) * ESCAPE_CASH_PER_STAR;
}
