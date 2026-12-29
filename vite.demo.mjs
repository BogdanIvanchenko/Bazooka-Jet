// Builds the demo as one file that opens with a double click: `npm run demo`, then send demo/Voxel Suburb.html
import { defineConfig } from 'vite';

const NAME = 'Voxel Suburb.html';
/** Shown while the game is read, and if the browser can't run it. */
const COVER = `<div id="demo-cover"><h1>Voxel Suburb</h1><p>Building the town…</p></div>
<script>(function () {
  var gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) window.noDemo = document.querySelector('#demo-cover p').textContent = 'This browser can’t draw 3D (WebGL 2). Please open the file in a current Chrome or Edge, and turn on “Use graphics acceleration” in its settings under System.';
})();</script>`;

const oneFile = {
  name: 'one-file',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'], js = Object.values(bundle).filter((f) => f.type === 'chunk'), css = Object.values(bundle).filter((f) => f.fileName.endsWith('.css'));
    if (js.length !== 1) this.error(`There must be one script, not ${js.length}`);
    const code = js[0].code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    let html = page.source.replace(/<script type="module"[^>]*><\/script>/, '').replace(/<link rel="stylesheet"[^>]*>/, '').replace(/<title>.*?<\/title>/, '<title>Voxel Suburb</title>');
    html = html.replace('</head>', () => `<style>${css.map((f) => f.source).join('\n')}</style>\n</head>`).replace('<body>', () => `<body>\n${COVER}`);
    html = html.replace('</body>', () => `<script type="module">if (!window.noDemo) {\n${code}\n}</script>\n</body>`);
    for (const f of Object.keys(bundle)) delete bundle[f];
    this.emitFile({ type: 'asset', fileName: NAME, source: html });
  },
};

export default defineConfig({
  mode: 'demo',
  plugins: [oneFile],
  build: { outDir: 'demo', emptyOutDir: true, target: 'es2022', assetsInlineLimit: () => true, cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } },
});
