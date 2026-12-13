// @ts-check
/**
 * Minimal structural types shared by the delta adapter. They mirror the DSH
 * LLM vocabulary but avoid importing the host package from a linked plugin.
 */

/**
 * @typedef {object} GenerateOptionsLike
 * @property {string} provider
 * @property {string} model
 * @property {string} [reasoningEffort]
 * @property {any[]} messages
 * @property {string} [system]
 * @property {any[]} [tools]
 * @property {number} [temperature]
 * @property {number} [maxTokens]
 * @property {AbortSignal} [signal]
 * @property {string} [sessionId]
 * @property {string} [purpose]
 */

/** @typedef {any} StreamChunkLike */

export {};
