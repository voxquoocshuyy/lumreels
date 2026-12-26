// Điểm vào của research: validator + workflows + handler offline.
import './offline.mjs'; // đăng ký handler offline (side-effect)
export { validateClaims, RawClaimSchema, normalize, MIN_QUOTE, MAX_QUOTE } from './evidence.mjs';
export { WORKFLOWS, runWorkflow, MAX_DOCS } from './workflows.mjs';
