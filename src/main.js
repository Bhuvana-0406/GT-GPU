// Entry point. The composition lives in src/boot/game.js: it builds the world, wires
// the systems and starts the frame loop. Keeping this file tiny makes the startup order
// easy to find and lets tests import the boot module without a browser entry point.
import './boot/game.js';
