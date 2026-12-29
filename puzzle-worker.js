/* Runs the solver off the main thread. */
importScripts('puzzle-engine.js');
onmessage = e => {
  const { fn, a } = e.data, E = self.PuzzleEngine;
  try {
    if (fn === 'guaranteed') postMessage(E.guaranteed(a[0], a[1]));
    else if (fn === 'block') postMessage(E.bestBlock(a[0], 3000));
    else if (fn === 'solve') postMessage(E.solve(a[0], 8000));
    else if (fn === 'judge') postMessage(E.judge(a[0], a[1], a[2]));
  } catch (err) { postMessage({ error: String(err) }); }
};
