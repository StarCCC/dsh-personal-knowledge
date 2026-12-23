import { build } from 'esbuild';
await build({entryPoints:['src/client/index.js'],outfile:'dist/client.js',bundle:true,platform:'browser',format:'cjs',target:'es2022',
  external:['react'],minify:true,
  banner:{js:'window.__ModuleLoader__.load({id:"dsh-personal-knowledge",factory(require){var module={exports:{}};var exports=module.exports;'},
  footer:{js:'return module.exports;}});'},
});
console.log('Built DSH client factory: dist/client.js');
