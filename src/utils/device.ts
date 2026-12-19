export type DeviceControlMode = 'auto' | 'pc' | 'mobile';

export function detectIsMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const uaMobile = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile/i.test(ua);
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const hasTouch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;

  if (uaMobile) return true;
  if (coarsePointer && hasTouch) return true;
  return false;
}

export function resolveIsMobile(mode?: DeviceControlMode): boolean {
  if (mode === 'mobile') return true;
  if (mode === 'pc') return false;
  return detectIsMobileDevice();
}
