// Kimi 2.8.1 在自定义行后强制追加第二份上下文。仅在自定义行已就绪时合并。
import {readFileSync,writeFileSync,copyFileSync,constants,realpathSync} from 'node:fs';
import {dirname,join} from 'node:path';
const entry=realpathSync(process.argv[2]);
const pkg=JSON.parse(readFileSync(join(dirname(entry),'../package.json'),'utf8'));
if(pkg.name!=='@moonshot-ai/kimi-code'||pkg.version!=='2.8.1')throw Error('Kimi 版本需要复核');
const source=readFileSync(entry,'utf8');
const needle='return [truncateToWidth(line1, width), truncateToWidth(line2, width)];';
const replacement=`if (customLine !== null) {\n                const rows = [truncateToWidth(line1, width)];\n                if (hint) rows.push(truncateToWidth(hint, width));\n                return rows;\n            }\n            ${needle}`;
if(!source.includes(replacement)) {
  if(source.split(needle).length!==2)throw Error('无法唯一定位 Kimi 状态区');
  copyFileSync(entry,entry+'.pre-herdr-footer',constants.COPYFILE_EXCL);
  writeFileSync(entry,source.replace(needle,replacement));
}

// 将实际渲染列数传给状态命令，随窗格尺寸重新排版。
const current=readFileSync(entry,'utf8');
const oldCall='this.statusLineRunner.maybeRefresh(this.statusLinePayload());';
const newCall='this.statusLineRunner.maybeRefresh({...this.statusLinePayload(), columns: width});';
if(!current.includes(newCall)){
  if(current.split(oldCall).length!==2)throw Error('无法唯一定位 Kimi 状态区宽度');
  writeFileSync(entry,current.replace(oldCall,newCall));
}
