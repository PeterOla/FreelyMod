import { EventEmitter } from "node:events";

/** Everything the UI shows travels over this bus as { type, content } messages. */
export const eventBus = new EventEmitter();
