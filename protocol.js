export const SERVICE_UUID = "0000ffe0-0000-1000-8000-00805f9b34fb";
export const CHARACTERISTIC_UUID = "0000ffe1-0000-1000-8000-00805f9b34fb";
const GATT_CONNECT_TIMEOUT_MS = 15000;

export function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
    })
  ]).finally(() => clearTimeout(timeoutId));
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value)));
}

export function padFrame(prefix) {
  const frame = [0x7b, 0xff, ...prefix];
  while (frame.length < 8) frame.push(0xff);
  frame.push(0xbf);
  return new Uint8Array(frame);
}

export function powerFrame(on) {
  return padFrame([0x04, on ? 1 : 0]);
}

export function brightnessFrame(percent) {
  const pct = Math.round(clamp(percent, 0, 100));
  const step = Math.round(pct * 32 / 100);
  return padFrame([0x01, step, pct, 0x00]);
}

export function colorFrame(rgb, order = "RGB") {
  const source = { R: clamp(rgb.r, 0, 255), G: clamp(rgb.g, 0, 255), B: clamp(rgb.b, 0, 255) };
  const reordered = [
    source[order[0]],
    source[order[1]],
    source[order[2]]
  ];
  return padFrame([0x07, ...reordered, 0x00]);
}

export function speedFrame(percent) {
  return padFrame([0x02, Math.round(clamp(percent, 1, 100)), 0xff, 0x00]);
}

export function effectFrame(mode) {
  const id = mode === "auto" ? 0xff : Math.round(clamp(mode, 1, 210));
  return padFrame([0x03, id]);
}

export function musicModeFrame(mode = 1, sensitivity = 50) {
  return padFrame([0x0b, Math.round(clamp(mode, 1, 4)), 0x00]);
}

export function sensitivityFrame(value) {
  return padFrame([0x0c, Math.round(clamp(value, 0, 100)), 0x00]);
}

export function reorderRgb(rgb, order) {
  const source = { R: rgb.r, G: rgb.g, B: rgb.b };
  return {
    r: source[order[0]],
    g: source[order[1]],
    b: source[order[2]]
  };
}

export class LedTransport {
  constructor(onStatus = () => {}) {
    this.device = null;
    this.characteristic = null;
    this.selectionCompleted = false;
    this.onStatus = onStatus;
    this.queue = Promise.resolve();
  }

  async connect(acceptAllDevices = false) {
    if (!navigator.bluetooth) throw new Error("Web Bluetooth is unavailable. Use Chrome or Edge on localhost or a secure HTTPS page.");
    this.selectionCompleted = false;
    this.onStatus("Choosing controller...");
    this.device = await navigator.bluetooth.requestDevice(acceptAllDevices
      ? { acceptAllDevices: true, optionalServices: [SERVICE_UUID] }
      : { filters: [{ namePrefix: "LEDDMX" }], optionalServices: [SERVICE_UUID] });
    this.selectionCompleted = true;
    this.device.addEventListener("gattserverdisconnected", () => {
      this.characteristic = null;
      this.onStatus("Disconnected");
    });
    this.onStatus("Opening Bluetooth connection...");
    const connectPromise = this.device.gatt.connect();
    let server;
    try {
      server = await withTimeout(
        connectPromise,
        GATT_CONNECT_TIMEOUT_MS,
        "Timed out opening the Bluetooth connection. Close the LED LAMP app on other devices, power-cycle the controller, then retry."
      );
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Timed out")) {
        connectPromise.then(lateServer => lateServer.disconnect()).catch(() => {});
      }
      throw error;
    }
    this.onStatus("Discovering LEDDMX service...");
    const service = await withTimeout(
      server.getPrimaryService(SERVICE_UUID),
      GATT_CONNECT_TIMEOUT_MS,
      "Timed out discovering the LEDDMX GATT service (FFE0)."
    );
    this.onStatus("Finding LED control characteristic...");
    this.characteristic = await withTimeout(
      service.getCharacteristic(CHARACTERISTIC_UUID),
      GATT_CONNECT_TIMEOUT_MS,
      "Timed out finding the LED control characteristic (FFE1)."
    );
    this.onStatus(`Connected: ${this.device.name || "LEDDMX"}`);
  }

  async write(frame, acknowledge = false) {
    if (!this.characteristic) throw new Error("Controller is not connected");
    this.queue = this.queue.catch(() => {}).then(async () => {
      const { properties } = this.characteristic;
      if (properties.writeWithoutResponse && typeof this.characteristic.writeValueWithoutResponse === "function") {
        await this.characteristic.writeValueWithoutResponse(frame);
      } else if (properties.write && typeof this.characteristic.writeValueWithResponse === "function") {
        await this.characteristic.writeValueWithResponse(frame);
      } else if (typeof this.characteristic.writeValue === "function") {
        await this.characteristic.writeValue(frame);
      } else {
        throw new Error("This Bluefy version does not expose a supported GATT write method.");
      }
      if (acknowledge && this.characteristic.properties.read) {
        await this.characteristic.readValue();
      }
    });
    return this.queue;
  }

  disconnect() {
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }
}

