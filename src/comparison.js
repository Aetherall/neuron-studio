import { copy } from "./state.js";

class RuntimeController {
  #adapter = null;
  #abortController = null;
  #callbacks;

  constructor(callbacks) {
    this.#callbacks = callbacks;
  }

  get connected() {
    return this.#adapter !== null;
  }

  get busy() {
    return this.#abortController !== null;
  }

  setAdapter(adapter) {
    if (adapter !== null && typeof adapter?.runComparison !== "function")
      throw new Error("Adapter must implement runComparison().");
    this.stop();
    this.#adapter = adapter;
    this.#callbacks.onConnection?.(this.connected);
  }

  stop() {
    if (!this.#abortController) return;
    this.#abortController.abort();
    this.#abortController = null;
    this.#callbacks.onBusy?.(false);
  }

  async compare(request) {
    if (!this.#adapter) return false;
    this.stop();
    const abortController = new AbortController();
    this.#abortController = abortController;
    this.#callbacks.onBusy?.(true);
    this.#callbacks.onStart?.();
    const isActive = () => this.#abortController === abortController && !abortController.signal.aborted;
    try {
      const result = await this.#adapter.runComparison({
        ...copy(request),
        signal: abortController.signal,
        onToken: (output) => {
          if (isActive() && ["baseline", "steered"].includes(output.branch))
            this.#callbacks.onOutput?.(output);
        },
      });
      if (!isActive()) return true;
      for (const branch of ["baseline", "steered"]) {
        if (result?.[branch]) {
          this.#callbacks.onOutput?.({
            branch,
            text: result[branch].text,
            tokenCount: result[branch].tokens,
          });
        }
      }
    } catch (error) {
      if (isActive() && error.name !== "AbortError") this.#callbacks.onError?.(error);
    } finally {
      if (this.#abortController === abortController) {
        this.#abortController = null;
        this.#callbacks.onBusy?.(false);
      }
    }
    return true;
  }
}

export { RuntimeController };
