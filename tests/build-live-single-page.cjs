// Assemble the live page into one HTML transfer, preserving original evaluation order.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const target='live/index.html';let html=fs.readFileSync(target,'utf8');
const match=html.match(/const files=(\[[^\]]+\]);try\{let done=0;const parts=await Promise\.all\([\s\S]*?\(0,eval\)\(parts\.join\('\\n\\n'\)\)/);
assert.ok(match,'Live source loader not found');
const files=vm.runInNewContext(match[1]);assert.equal(files.length,20);
const bundle=files.map(f=>fs.readFileSync(path.resolve('live',f),'utf8')).join('\n\n');
new vm.Script(bundle,{filename:'live-app-bundle.js'});
const json=JSON.stringify(bundle).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
html=html.replace(match[0],()=> 'try{root.textContent="Открываем приложение…";(0,eval)('+json+')');
assert.ok(!html.includes('const parts=await Promise.all(files.map'));
new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1],{filename:'live/index.html'});
fs.writeFileSync(target,html);console.log('Live single-page bundle: '+files.length+' scripts, '+Buffer.byteLength(html)+' bytes; syntax passed');
