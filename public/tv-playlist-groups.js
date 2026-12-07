// Build navigation exclusively from the current playlist; never consult legacy IDs.
export function playlistTvGroups(sourceGroups=[]){
 const categories=new Map(),groups=[],channels=[];
 for(const group of sourceGroups){
  const item=group.primary;if(!item)continue;
  groups.push(group);channels.push(item);
  const seen=new Set();
  for(const entry of [item,...(group.variants||[]).map(row=>row.item)]){
   const parts=String(entry?.group||'Sem categoria').split('|').map(x=>x.trim()).filter(Boolean);
   const label=parts[0]||'Sem categoria',subLabel=parts.slice(1).join(' | ');
   const key='playlist:'+label;
   let category=categories.get(key);
   if(!category){category={key,label,groups:[],channels:[],subgroups:[]};categories.set(key,category)}
   if(!seen.has(key)){seen.add(key);category.groups.push(group);category.channels.push(item)}
   if(subLabel){
    let sub=category.subgroups.find(row=>row.key===subLabel);
    if(!sub){sub={key:subLabel,label:subLabel,groups:[],channels:[]};category.subgroups.push(sub)}
    const subKey=JSON.stringify([key,subLabel]);
    if(!seen.has(subKey)){seen.add(subKey);sub.groups.push(group);sub.channels.push(item)}
   }
  }
 }
 return {groups,channels,categories:[...categories.values()]};
}
