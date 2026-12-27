import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const base=path.dirname(fileURLToPath(import.meta.url));
const workspace=path.resolve(base,'../..');
const require=createRequire(import.meta.url);
const runtime=await require(path.join(workspace,'桌面工作台/src/unit-render-harness.cjs')).resolveLocalHyperframesRuntime(workspace);
if(!runtime)throw Error('找不到本机已有的 HyperFrames 运行时');
const puppeteer=createRequire(runtime.entryPath)('puppeteer-core');
const executablePath='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await puppeteer.launch({executablePath,headless:true,args:['--disable-gpu','--allow-file-access-from-files']});
try{
 const page=await browser.newPage();
 const dir=path.join(base,'illustrations');let count=0;
 for(const file of await fs.readdir(dir)){
  if(!file.endsWith('.svg')||file==='paper.svg')continue;
  const source=await fs.readFile(path.join(dir,file),'utf8');
  const viewBox=source.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  await page.setViewport({width:800,height:Math.round(800*viewBox[3]/viewBox[2]),deviceScaleFactor:1});
  await page.goto(pathToFileURL(path.join(dir,file)).href,{waitUntil:'load'});
  await page.screenshot({path:path.join(dir,file.replace(/\.svg$/,'.png')),omitBackground:true});count++;
 }
 console.log(JSON.stringify({transparentPngCount:count,directory:dir}));
}finally{await browser.close();}
