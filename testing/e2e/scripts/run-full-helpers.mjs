// Needs a native build (iOS: full Xcode build instead of a bundle swap).
export const mobileNative = [
  /^client\/touchpoints\/mobile\/(plugins|assets)\//,
  /^client\/touchpoints\/mobile\/(app\.config\.ts|app\.base\.json|package\.json|eas\.json)$/,
];
