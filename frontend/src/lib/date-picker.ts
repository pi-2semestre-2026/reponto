export function openDatePicker(input: HTMLInputElement) {
  try { input.showPicker?.(); } catch { input.focus(); }
}
