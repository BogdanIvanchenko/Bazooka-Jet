// Builds the low-poly test as one file that opens with a double click: `npx vite build --config lowpoly/vite.config.mjs`, then open lowpoly/play/Low-poly test.html
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const oneFile = {
  name: 'one-file',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'], js = Object.values(bundle).filter((f) => f.type === 'chunk');
    if (js.length !== 1) this.error(`There must be one script, not ${js.length}`);
    const code = js[0].code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    const html = page.source.replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script type="module">\n${code}\n</script>\n</body>`);
    for (const f of Object.keys(bundle)) delete bundle[f];
    this.emitFile({ type: 'asset', fileName: 'Low-poly test.html', source: html });
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [oneFile],
  build: { outDir: 'play', emptyOutDir: true, target: 'es2022', assetsInlineLimit: () => true, modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } },
});
