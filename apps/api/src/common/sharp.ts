/**
 * sharp for the whole API: import it from here, never from the package.
 *
 * An SVG is not a picture but a program for drawing one, and sharp runs it inside
 * the process that also delivers the alerts. That loader is switched off here, for
 * every file whatever its name says; draw-svg.ts draws one in a process of its own.
 */
import sharp from 'sharp';

sharp.block({ operation: ['VipsForeignLoadSvg'] });

export default sharp;
