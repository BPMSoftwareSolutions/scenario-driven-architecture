import type { ClockPort } from "../../ports/infrastructure-ports.js";

export class SystemClock implements ClockPort {
  now(): string {
    return new Date().toISOString();
  }
}
