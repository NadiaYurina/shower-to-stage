/** Строка в журнал сервера разработки; в собранной версии ничего не делает. */
export function log(event: string, collect: () => object = () => ({})): void {
  if (!import.meta.env?.DEV) return;
  let details: object;
  try {
    details = collect();
  } catch (error) {
    details = { broken: String(error) }; // журнал не должен ломать то, за чем следит
  }
  void fetch("/log", { method: "POST", body: JSON.stringify({ t: Math.round(performance.now()), event, ...details }), keepalive: true }).catch(() => {});
}
