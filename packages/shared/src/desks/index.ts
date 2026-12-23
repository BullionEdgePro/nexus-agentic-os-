export * from "./types.js";
export * from "./lanes.js";
export * from "./dashboard.js";
export * from "./followups.js";
export * from "./conflicts.js";
export * from "./growth.js";
export * from "./ai-manager.js";
export {
  STUCK_DAYS,
  QUOTE_EXPIRES_DAYS,
  quoteStatus,
  quoteIsLive,
  atOrAfterStep,
  isStuck,
  missingDocuments,
  formatFee,
  serviceProblem,
  // `moveProblem` and `closeProblem` already exist in workflows/board.ts (the SFS
  // board) and both are re-exported from the package root, so the desk's two
  // go out under a desk prefix. desks/rules.ts keeps the plain names.
  moveProblem as deskMoveProblem,
  closeProblem as deskCloseProblem,
} from "./rules.js";
