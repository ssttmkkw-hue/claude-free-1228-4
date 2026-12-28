import { defineConfig, type Plugin } from 'vite';

/**
 * 把脚本、样式和图标全部塞进一个 index.html。
 * 浏览器不允许 file:// 页面加载外部模块脚本，内联后双击即可打开。
 */
function singleFile(): Plugin {
  return {
    name: 'tofu-single-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = Object.values(bundle).find((f) => f.fileName.endsWith('.html'));
      if (html?.type !== 'asset') return;
      let page = String(html.source);
      let js = '';
      for (const [k, f] of Object.entries(bundle)) {
        if (f.type === 'chunk') {
          js += f.code;
          delete bundle[k];
        } else if (k.endsWith('.css')) {
          const css = String(f.source);
          page = page.replace(/<link rel="stylesheet"[^>]*>/, () => `<style id="tofu-css">${css}</style>`);
          delete bundle[k];
        }
      }
      page = page.replace(/<script type="module"[^>]*><\/script>/, '');
      page = page.replace('</body>', () => `<script id="tofu-app">${js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>\n</body>`);
      html.source = page;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [singleFile()],
  build: { target: 'es2022', modulePreload: false, cssCodeSplit: false, assetsInlineLimit: 1e8, chunkSizeWarningLimit: 2000, rollupOptions: { output: { format: 'iife' } } },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 300000 },
} as Parameters<typeof defineConfig>[0]);
