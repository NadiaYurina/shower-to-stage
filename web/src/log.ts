/** A line to the development server's log; does nothing in the built version. */
export function log(event: string, collect: () => object = () => ({})): void {
  if (!import.meta.env?.DEV) return;
  let details: object;
  try {
    details = collect();
  } catch (error) {
    details = { broken: String(error) }; // the log must not break what it watches
  }
  void fetch("/log", { method: "POST", body: JSON.stringify({ t: Math.round(performance.now()), event, ...details }), keepalive: true }).catch(() => {});
}
