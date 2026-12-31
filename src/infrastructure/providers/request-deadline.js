'use strict';

/**
 * Per-request time budget. The middleware stamps `res.locals.deadline` and
 * holds the same deadline in the request's async context; every provider
 * wait, timeout and retry reads `remainingMs(locals)` and stops before it.
 * A call deep in a service that has no `locals` to pass still gets the
 * request's deadline from the context — without it each such call started a
 * fresh 25 s budget and a hung provider held the request past API Gateway's
 * cut-off. With no deadline anywhere (jobs, tests) `remainingMs` answers a
 * whole default budget every time it is asked, so `providerCall` fixes one
 * deadline when it starts (`deadlineFor`) and its retries count down against
 * that. Each call fixes its own: a job's calls in a row each get a budget.
 *
 * Default 25 s: API Gateway gives up at 29 s.
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const DEFAULT_BUDGET_MS = 25000;

const requestContext = new AsyncLocalStorage();

const budgetMs = () => Number(process.env.REQUEST_BUDGET_MS) || DEFAULT_BUDGET_MS;

const requestDeadline = (req, res, next) => {
  res.locals.deadline = Date.now() + budgetMs();
  requestContext.run({ deadline: res.locals.deadline }, next);
};

const held = (locals) => {
  const deadline = locals?.deadline ?? requestContext.getStore()?.deadline;
  return typeof deadline === 'number' ? deadline : null;
};

/**
 * @param {Object} [locals]
 * @returns {number} milliseconds left (may be ≤ 0 once spent).
 */
const remainingMs = (locals) => {
  const deadline = held(locals);
  return deadline === null ? budgetMs() : deadline - Date.now();
};

/**
 * The deadline a call starting now runs under: the one `locals` or the
 * request holds, as it is, or a whole default budget from now.
 * @param {Object} [locals]
 * @returns {number} epoch milliseconds.
 */
const deadlineFor = (locals) => held(locals) ?? Date.now() + budgetMs();

const budgetExhausted = () => {
  const error = new Error('The request time budget is spent, please retry.');
  error.statusCode = 503;
  error.errorCode = 'request_budget_exhausted';
  return error;
};

/**
 * @throws 503 `request_budget_exhausted` when nothing is left.
 * @returns {number} milliseconds left.
 */
const assertBudget = (locals) => {
  const remaining = remainingMs(locals);
  if (remaining <= 0) throw budgetExhausted();
  return remaining;
};

module.exports = {
  requestDeadline,
  remainingMs,
  deadlineFor,
  assertBudget,
  budgetExhausted,
  DEFAULT_BUDGET_MS,
};
