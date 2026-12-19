import { readdir, stat, writeFile } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public', 'kenney-audio');
const packs = [
  { id: 'ui-audio', name: 'UI Audio', category: 'effects', source: 'https://kenney.nl/assets/ui-audio' },
  { id: 'interface-sounds', name: 'Interface Sounds', category: 'effects', source: 'https://kenney.nl/assets/interface-sounds' },
  { id: 'music-jingles', name: 'Music Jingles', category: 'music', source: 'https://kenney.nl/assets/music-jingles' },
  { id: 'voiceover-pack', name: 'Voiceover Pack', category: 'voice', source: 'https://kenney.nl/assets/voiceover-pack' }
];
async function walk(dir) {
  const out=[];
  for (const ent of await readdir(dir,{withFileTypes:true})) {
    const p=join(dir,ent.name);
    if(ent.isDirectory()) out.push(...await walk(p));
    else if(['.ogg','.wav','.mp3'].includes(extname(ent.name).toLowerCase())) out.push(p);
  }
  return out;
}
const result=[];
for(const pack of packs) {
  const dir=join(root,pack.id);
  let files=[];
  try { files=await walk(dir); } catch {}
  result.push({...pack,files:files.map(path=>{
    const relativePath=relative(dir,path).split(/[\\\\/]/).join('/');
    const filename=relativePath.split('/').pop();
    const clean=filename.slice(0,filename.lastIndexOf('.')).split(/[-_ ]+/).map(part=>part.charAt(0).toUpperCase()+part.slice(1)).join(' ');
    const url='/kenney-audio/'+pack.id+'/'+relativePath.split('/').map(encodeURIComponent).join('/');
    return {id:pack.id+'/'+relativePath,name:clean,filename,url,mime:extname(filename).toLowerCase()==='.wav'?'audio/wav':extname(filename).toLowerCase()==='.mp3'?'audio/mpeg':'audio/ogg'};
  })});
}
const total=result.reduce((n,p)=>n+p.files.length,0);
await writeFile(join(root,'manifest.json'),JSON.stringify({license:'CC0-1.0',total,packs:result},null,2));
console.log(`Catálogo Kenney integrado: ${total} audios en ${result.length} paquetes`);
