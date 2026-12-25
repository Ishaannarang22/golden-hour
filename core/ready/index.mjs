// The designs that come with Golden Hour. They are written with the same system as any agent's (save_design, gh in
// extension/card.html), so agents can use them, read them with get_design, and save their own version under the same id.
// Here an html is an ordinary template literal, so its own backticks and ${ are escaped.
import workBoard from './work-board.mjs';
import project from './project.mjs';
import replies from './replies.mjs';
import dayPlan from './day-plan.mjs';
import horizon from './horizon.mjs';
import choice from './choice.mjs';
import steps from './steps.mjs';

export const READY = [workBoard, project, replies, dayPlan, horizon, choice, steps].map((d) => ({ ...d, agent: 'Golden Hour', version: 1 }));
