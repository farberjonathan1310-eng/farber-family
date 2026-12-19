import type { Plugin } from 'vite';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { centeredIcon } from './center-brand.mjs';

let outputDir = '';
const centeredPath = (size: number) => '/resources/farber-' + 'centered-' + size + '.png';
function replaceLogoPaths(value: string) {
  for (const size of [192, 512]) {
    value = value.split('/resources/farber-brand-' + size + '.png').join(centeredPath(size));
  }
  return value;
}

export const farberIconPlugin: Plugin = {
    name: 'farber-verified-original-alignment',
    enforce: 'pre',
    apply: 'build',
    // Preserve the hosting platform's build overrides while keeping the default Vite layout explicit.
    config() {
      return {
        build: {
          ...(process.env.APPDEPLOY_VITE_OUT_DIR ? { outDir: process.env.APPDEPLOY_VITE_OUT_DIR } : {}),
          sourcemap: process.env.APPDEPLOY_VITE_SOURCEMAP === 'hidden' ? 'hidden' : false,
        },
      };
    },
    configResolved(config) {
      outputDir = resolve(config.root, config.build.outDir);
    },
    transform(code, id) {
      if (id.split('?')[0].endsWith('/src/pilot.js')) {
        return {code: replaceLogoPaths(code), map: null};
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return replaceLogoPaths(html);
      }
    },
    generateBundle() {
      for (const size of [192, 512]) {
        const png = centeredIcon(size);
        this.emitFile({
          type: 'asset',
          fileName: centeredPath(size).slice(1),
          source: png
        });
      }
    },
    writeBundle() {
      const manifestPath = resolve(outputDir, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if(manifest.name!=='FARBER FAMILY'||manifest.id!=='/'||manifest.lang!=='he'||manifest.dir!=='rtl'||manifest.start_url!=='/'||manifest.scope!=='/'||manifest.display!=='standalone'||!Array.isArray(manifest.icons)||manifest.icons.length!==2)throw new Error('FARBER PWA identity or icon count mismatch');
      const sizes=new Set<number>();
      for (const icon of manifest.icons) {
        const size = Number(icon.sizes.split('x')[0]);
        if ((size!==192&&size!==512)||sizes.has(size)||icon.sizes!==size+'x'+size||icon.type!=='image/png'||icon.purpose!=='any')throw new Error('FARBER PWA icon declaration mismatch');
        sizes.add(size);
        const path = centeredPath(size);
        const bytes = fs.readFileSync(resolve(outputDir, path.slice(1)));
        const verified = centeredIcon(size);
        if (!bytes.equals(verified)||bytes.length<24||bytes.readUInt32BE(0)!==0x89504e47||bytes.readUInt32BE(4)!==0x0d0a1a0a||bytes.readUInt32BE(12)!==0x49484452||bytes.readUInt32BE(16)!==size||bytes.readUInt32BE(20)!==size) throw new Error('FARBER centered logo output mismatch');
        icon.src = path;
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      const html=fs.readFileSync(resolve(outputDir,'index.html'),'utf8');
      const links=[...html.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]);
      const attr=(tag:string,name:string)=>new RegExp('(?:^|\\s)'+name+'=["\\\']([^"\\\']+)["\\\']','i').exec(tag)?.[1];
      const exactLink=(rel:string,href:string)=>{const found=links.filter(t=>attr(t,'rel')===rel);return found.length===1&&attr(found[0],'href')===href;};
      if(!exactLink('manifest','/manifest.json')||!exactLink('apple-touch-icon',centeredPath(512))||!exactLink('icon',centeredPath(192)))throw new Error('FARBER PWA build contract mismatch');
      if(!manifest.icons.every((icon:{src:string})=>icon.src.startsWith('/resources/')&&fs.existsSync(resolve(outputDir,icon.src.slice(1)))))throw new Error('FARBER PWA icon missing');
    }
  };
