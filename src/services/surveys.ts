import mongoose from 'mongoose'
import { Resvg } from '@resvg/resvg-js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits as P,
  type Client,
  type Guild,
  type ThreadChannel,
  MessageFlags,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
  type UserSelectMenuInteraction
} from 'discord.js'
import { staffChannels as ch } from '../config/staffChannels'
import { getGuildConfig } from './guild'
import { staffApi } from './staff'
import { greenEmbed } from './asociaciones'
import { staffRank } from './permissions'

// Cartel semanal

export type Shift={localDay:string;weekday:number;primaryId:string|null;backupIds:string[];effectiveId:string|null;declined:string[];status:string;revision:number;noticeRevision:number;publication?:{authorId:string;messageId:string}}
export type Week={today:string;items:Shift[];members:{id:string;name:string;avatarUrl:string}[];templates:{weekday:number;revision:number;primaryId:string|null;backupIds:string[]}[];sync?:{url?:string}}
export const weekdays=['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo']
export const label:Record<string,string>={published:'Realizada',confirmed:'Confirmada',pending:'Pendiente',uncovered:'Sin cobertura',review:'Sin realizar',cancelled:'Suspendida'}
const asset=(file:string)=>fileURLToPath(new URL('../assets/surveys/'+file,import.meta.url))
const escape=(s:string)=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]!))
// La imagen solo lleva Inter y Lilita: letras decorativas (𝘼, 𝕯…) pasan a normales y se quitan emojis y símbolos.
const plain=(s:string)=>s.normalize('NFKC').replace(/[^\p{L}\p{N}\p{P}\p{Zs}|+]/gu,'').replace(/\s{2,}/g,' ').trim()||s
const limit=(s:string,n:number)=>[...s].length>n?[...s].slice(0,n-1).join('')+'…':s
export const display=(week:Week,id:string|null)=>week.members.find(m=>m.id===id)?.name || id || 'Por asignar'
export const describe=(w:Week,s:Shift)=>weekdays[s.weekday-1]+' · '+display(w,s.primaryId)+' · Refuerzos: '+(s.backupIds.map(id=>display(w,id)).join(', ')||'Sin refuerzos')+' · '+(s.publication?'Realizada por '+display(w,s.publication.authorId):label[s.status])
/** Quien sale en la tarjeta, como en el panel: quien publicó la encuesta o, si no consta, el titular. */
export const holder=(s:Shift)=>s.publication?.authorId||s.primaryId
export const boardSignature=(week:Week)=>createHash('sha256').update(JSON.stringify([week.today,week.items.map(s=>[describe(week,s),s.effectiveId,week.members.find(m=>m.id===holder(s))?.avatarUrl])])).digest('hex')
const avatars=new Map<string,Buffer>()
async function avatar(url?:string) {
  if(!url || !url.startsWith('https://cdn.discordapp.com/')) return null
  if(avatars.has(url))return avatars.get(url)
  const res=await fetch(url,{signal:AbortSignal.timeout(2000)}).catch(()=>null)
  if(!res?.ok)return null
  const value=Buffer.from(await res.arrayBuffer())
  if(value.length>262144)return null
  if(avatars.size>=128)avatars.delete(avatars.keys().next().value!)
  avatars.set(url,value)
  return value
}
export async function renderBoard(w:Week) {
  const height=370+Math.max(1,...w.items.map(s=>s.backupIds.length))*29, width=1400
  const text=(x:number,y:number,s:string,size:number,color='#e8edf0',font='Inter',anchor='middle')=>`<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" text-anchor="${anchor}" fill="${color}">${escape(s)}</text>`
  const img=(file:string,mime:string)=>'data:image/'+mime+';base64,'+readFileSync(asset(file)).toString('base64')
  const parts=[`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#0a0b10"/><image width="1400" height="${height}" preserveAspectRatio="xMidYMid slice" xlink:href="${img('arena.jpg','jpeg')}"/><image x="28" y="15" width="52" height="52" xlink:href="${img('ts.png','png')}"/>`,
    text(98,54,'Agenda de encuestas',38,'#f3faf9','Lilita One','start'),text(1360,49,w.items[0].localDay+'   /   '+w.items.at(-1)!.localDay,19,'#a9c6c4','Inter','end')]
  const photos=await Promise.all(w.items.map(s=>avatar(w.members.find(m=>m.id===holder(s))?.avatarUrl)))
  w.items.forEach((s,i)=>{
    const x=18+i*195,cx=x+94, today=s.localDay===w.today, who=holder(s), name=who&&!w.members.some(m=>m.id===who)?'Antiguo staff':plain(display(w,who))
    parts.push(`<rect x="${x}" y="88" width="188" height="${height-106}" rx="13" fill="#11151d" fill-opacity=".94" stroke="${today?'#2dd4bf':'#35414a'}"/>`,
      text(cx,129,weekdays[i],29,'#edf5f4','Lilita One'),`<circle cx="${cx}" cy="183" r="34" fill="#244044"/>`)
    if(photos[i])parts.push(`<clipPath id="avatar${i}"><circle cx="${cx}" cy="183" r="34"/></clipPath><image x="${cx-34}" y="149" width="68" height="68" clip-path="url(#avatar${i})" xlink:href="data:image/png;base64,${photos[i]!.toString('base64')}"/>`)
    else parts.push(text(cx,193,who?name.slice(0,2).toLocaleUpperCase('es'):'—',26))
    parts.push(text(cx,248,limit(name,15),22), text(cx,276,(today?'Hoy · ':'')+(label[s.status]||''),15,s.status==='published'?'#74e8bb':s.status==='review'?'#ffd281':'#84e4d6'),
      `<path d="M${x+12} 296h164" stroke="#34454d"/>`,text(cx,325,'Refuerzos',18,'#8ba6ac'))
    const names=s.backupIds.map(id=>plain(display(w,id)))
    ;(names.length?names:['Sin refuerzos']).forEach((n,j)=>parts.push(text(cx,355+j*29,limit(n,18),17)))
  })
  parts.push('</svg>')
  return Buffer.from(new Resvg(parts.join(''),{font:{loadSystemFonts:false,fontFiles:[asset('lilita.ttf'),asset('inter.ttf')],defaultFontFamily:'Inter'}}).render().asPng())
}

// Publicación y recordatorios

const state=()=>mongoose.connection.db!.collection<any>('staff_operations_state')
const dayAt=(at:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid'}).format(at)
export const nativePollsEnabled=()=>process.env.STAFF_INGEST_ENABLED==='1'
const url=(s:Shift)=>'https://panel.tscommunity.es/encuestas?fecha='+s.localDay
const token=(key:string)=>createHash('sha256').update(key).digest('hex').slice(0,24)
const row=new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId('staff-survey:mine').setLabel('Mis encuestas').setStyle(ButtonStyle.Primary),
  new ButtonBuilder().setCustomId('staff-survey:week').setLabel('Ver semana').setStyle(ButtonStyle.Secondary))
export async function thread(guild:Guild,spec:typeof ch.agenda|typeof ch.pollLogs,board=false) {
  const target=await guild.channels.fetch(spec.id,{force:true})
  const me=await guild.members.fetchMe()
  if(guild.id!==ch.guild || !target?.isThread() || target.parentId!==spec.parent || target.locked || !target.permissionsFor(me)?.has([P.ViewChannel,P.ReadMessageHistory,P.SendMessagesInThreads,...(board?[P.AttachFiles]:[])])) throw Error('Hilo o permisos de Discord no disponibles.')
  if(board) {
    const [members,config]=await Promise.all([guild.members.fetch(),getGuildConfig()])
    if(!config.staffRoleIds.length || !target.parent) throw Error('Audiencia de la agenda sin verificar.')
    const membership=target.type===ChannelType.PrivateThread?await target.members.fetch():null
    const publicViewer=members.some(m=>!m.user.bot && !m.roles.cache.some(r=>config.staffRoleIds.includes(r.id)) &&
      target.parent!.permissionsFor(m)?.has(P.ViewChannel) && (!membership||membership.has(m.id)||m.permissions.has(P.ManageThreads)))
    if(publicViewer)throw Error('Hay miembros ajenos al staff con acceso a la agenda.')
  }
  return target
}
export async function lease<T>(key:string,work:(record:any)=>Promise<T>) {
  const owner=randomUUID(),now=new Date()
  let record
  try {record=await state().findOneAndUpdate({_id:key,$or:[{leaseUntil:{$exists:false}},{leaseUntil:{$lte:now}}]},
    {$set:{owner,leaseUntil:new Date(+now+180000),guildId:ch.guild},$setOnInsert:{startedAt:now}},{upsert:true,returnDocument:'after'})}
  catch(e){if((e as {code:number}).code===11000)return;throw e}
  if(!record)return
  try{return await work(record)}
  catch(e){await state().updateOne({_id:key,owner},{$set:{error:e instanceof Error?e.message:'Entrega pendiente',failedAt:new Date()}});throw e}
  finally{await state().updateOne({_id:key,owner},{$unset:{leaseUntil:1,owner:1}})}
}
async function history(channel:ThreadChannel,marker:string,since:Date) {
  let before:string|undefined
  for(let i=0;i<25;i++){
    const messages=await channel.messages.fetch({limit:100,...(before?{before}:{})})
    const found=messages.find(m=>m.author.id===channel.client.user.id && m.content.includes(marker))
    if(found)return found
    const last=messages.last()
    if(messages.size<100||!last||last.createdTimestamp<+since)return null
    before=last.id
  }
  throw Error('Historial incompleto. Entrega pendiente de revisión.')
}
async function existing(target:ThreadChannel,record:any,marker:string) {
  if(record.messageId) {
    try{return await target.messages.fetch(record.messageId)}
    catch(e){if((e as {code:number}).code!==10008)throw e}
  }
  return history(target,marker,record.startedAt)
}
async function poster(guild:Guild,w:Week) {
  const key='poster:'+ch.guild,digest=boardSignature(w)
  await lease(key,async record=>{
    if(record.signature===digest && !record.error)return
    const target=await thread(guild,ch.agenda,true),marker='Agenda de encuestas · TS'
    const old=await existing(target,record,marker)
    let png:Buffer|undefined
    try{png=await renderBoard(w)}catch{}
    // Solo la imagen; el texto queda como respaldo si no se pudo generar.
    const content=png?'':'**'+marker+'**\n'+w.items.map(s=>describe(w,s).slice(0,230)).join('\n')
    const files=png?[new AttachmentBuilder(png,{name:'agenda.png',description:'Reparto de lunes a domingo. Ver semana muestra los nombres completos y el estado de cada día.'})]:[]
    const body={content,components:[row],allowedMentions:{parse:[] as never[]},files}
    const message=old?await old.edit({...body,attachments:[]}):await target.send({...body,nonce:token(key),enforceNonce:true})
    await state().updateOne({_id:key,owner:record.owner},{$set:{signature:png?digest:null,messageId:message.id,threadId:target.id,name:target.name,url:message.url,lastSuccess:new Date(),error:png?'':'Imagen pendiente de reintento.'}})
  })
}
export async function reconcilePolls(guild:Guild,day:string) {
  const target=await guild.channels.fetch(ch.polls)
  if(target?.type!==ChannelType.GuildText || !target.permissionsFor(await guild.members.fetchMe())?.has([P.ViewChannel,P.ReadMessageHistory])) throw Error('Historial de encuestas no disponible.')
  const pending:{messageId:string;authorId:string;at:Date}[]=[]
  let before:string|undefined
  for(let page=0;page<25;page++){
    const messages=await target.messages.fetch({limit:100,...(before?{before}:{})})
    const pollMessages=messages.filter(m=>!m.author.bot&&!!m.poll&&dayAt(m.createdAt)===day)
    // El historial llega de más reciente a más antiguo. No se acredita hasta conocer el día completo.
    for(const m of pollMessages.values()) pending.push({messageId:m.id,authorId:m.author.id,at:m.createdAt})
    const oldest=messages.last()
    if(!oldest||messages.size<100||dayAt(oldest.createdAt)<day) {
      for(const m of pending.sort((a,b)=>+a.at-+b.at||a.messageId.localeCompare(b.messageId))) await staffApi(null,'surveys/publication',m)
      return
    }
    before=oldest.id
  }
  throw Error('Día sin conciliar. Aviso en revisión.')
}
export async function deliver(guild:Guild,day:string) {
  if(day!==dayAt(new Date()))return
  const key='reminder:'+ch.guild+':'+day
  await lease(key,async record=>{
    if(record.completed)return
    const fetchShift=async()=>(await staffApi<Week>(null,'surveys/week?from='+day+'&to='+day)).items[0]
    let shift=await fetchShift()
    if(record.result===shift.noticeRevision && !record.error)return
    if(!['published','cancelled'].includes(shift.status)) {
      await reconcilePolls(guild,day)
      shift=await fetchShift()
    }
    const target=await thread(guild,ch.pollLogs),marker='Turno de encuestas · '+day
    const message=await existing(target,record,marker)
    if(shift.status==='published'||shift.status==='cancelled'){
      if(message)await message.edit({content:marker+' · '+(shift.status==='published'?'Publicada':'Suspendida'),embeds:[],allowedMentions:{parse:[]}})
      await state().updateOne({_id:key,owner:record.owner},{$set:{completed:true,lastSuccess:new Date(),error:''}})
      return
    }
    const revision=shift.noticeRevision, recipient=shift.effectiveId
    const content=marker+' · '+(recipient?'<@'+recipient+'> te toca publicar.':'Sin cobertura. Se necesita una reasignación.')+' '+url(shift)
    let sent=message
    if(!message || message.content!==content) {
      const current=await fetchShift()
      if(current.noticeRevision!==revision ||current.effectiveId!==recipient||dayAt(new Date())!==day)return
      // Un cambio de responsable necesita su propia mención; el mensaje anterior queda marcado como relevado.
      const markerForRevision=token(key+':'+revision)
      const recovered=message?.content===content?message:await history(target,content,record.startedAt)
      const calendarDay=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Madrid'}).format(new Date(day+'T12:00:00Z'))
      const embed=greenEmbed().setTitle('Encuesta del '+calendarDay).setURL(url(shift))
        .setDescription(recipient?'Publica la encuesta de hoy en <#'+ch.polls+'>.':'El turno necesita una persona disponible.')
        .setTimestamp()
      sent=recovered||await target.send({content,embeds:[embed],allowedMentions:{users:recipient?[recipient]:[],parse:[]},nonce:markerForRevision,enforceNonce:true})
      if(message&&sent.id!==message.id)await message.edit({content:marker+' · Relevado',embeds:[],allowedMentions:{parse:[]}})
    }
    await state().updateOne({_id:key,owner:record.owner},{$set:{result:revision,messageId:sent!.id,recipient,day,lastSuccess:new Date(),error:''}})
  })
}
let reconciledDay = ''
export function invalidateSurveyHistory() {reconciledDay=''}
export async function syncSurveys(client:Client) {
  if(!nativePollsEnabled() && process.env.STAFF_SURVEY_BOARD_ENABLED!=='1')return
  const guild=await client.guilds.fetch(ch.guild),today=dayAt(new Date())
  if(nativePollsEnabled() && reconciledDay!==today) {
    await reconcilePolls(guild,today)
    reconciledDay=today
  }
  if(process.env.STAFF_SURVEY_BOARD_ENABLED==='1')await poster(guild,await staffApi<Week>(null,'surveys/week'))
}

export async function checkDueSurveys(client:Client) {
  if(process.env.STAFF_SURVEY_REMINDERS_ENABLED!=='1' || !nativePollsEnabled())return
  const guild=await client.guilds.fetch(ch.guild)
  await deliver(guild,dayAt(new Date()))
}

// Interacciones

type UI=ButtonInteraction|ChatInputCommandInteraction|StringSelectMenuInteraction|UserSelectMenuInteraction
type Draft={_id:string;actor:string;primaryId:string|null;backupIds:string[];weekday:number;localDay:string;scope:string;revision:number;action:string;expiresAt:Date}
const drafts=()=>mongoose.connection.db!.collection<Draft>('staff_survey_drafts')
const btn=(customId:string,text:string,style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(customId).setLabel(text).setStyle(style)
const updateActions=['primary','backups','first','save']
const send=(i:UI,content:string,components:any[]=[])=>{
  const payload={content,components,allowedMentions:{parse:[] as never[]}}
  if(i.deferred||i.replied){
    if(i.isMessageComponent()&&updateActions.includes(i.customId.split(':')[1]))return i.followUp({...payload,flags:MessageFlags.Ephemeral})
    return i.editReply(payload)
  }
  return i.reply({...payload,flags:MessageFlags.Ephemeral})
}
async function draftCard(i:UI,d:Draft,w:Week) {
  const code='staff-survey:', buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(btn(code+'save:'+d._id,'Confirmar',ButtonStyle.Primary))
  const components:any[]=[]
  if(d.action!=='cancel'){
    const primary=new UserSelectMenuBuilder().setCustomId(code+'primary:'+d._id).setPlaceholder('Cambiar titular').setMaxValues(1)
    const backups=new UserSelectMenuBuilder().setCustomId(code+'backups:'+d._id).setPlaceholder('Elegir refuerzos').setMinValues(0).setMaxValues(25)
    if(d.backupIds.length)backups.setDefaultUsers(d.backupIds)
    components.push(new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(primary),new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(backups))
    if(d.backupIds.length>1)components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(code+'first:'+d._id).setPlaceholder('Mover un refuerzo al primer puesto').addOptions(d.backupIds.map(id=>({label:display(w,id).slice(0,100),value:id})))))
  }
  components.push(buttons)
  const text=(d.action==='cancel'?'Cancelar · ':'Reparto · ')+(d.scope==='template'?'Todos los '+weekdays[d.weekday-1].toLowerCase():'Solo esta semana · '+d.localDay)+'\nTitular · '+display(w,d.primaryId)+'\nRefuerzos · '+(d.backupIds.map(id=>display(w,id)).join(' → ')||'Sin refuerzos')
  if(i.isMessageComponent())return i.editReply({content:text,components,allowedMentions:{parse:[]}})
  return send(i,text,components)
}
export async function surveysInteraction(i:UI) {
  const parts=i.isChatInputCommand()?[]:i.customId.split(':')
  if(i.isMessageComponent()&&updateActions.includes(parts[1]))await i.deferUpdate()
  else await i.deferReply({flags:MessageFlags.Ephemeral})
  const rank=await staffRank(i)
  if(!rank.staff)return send(i,'Se requiere un rol de staff de TS.')
  const op=i.isChatInputCommand()?i.options.getSubcommand():parts[1]
  const w=await staffApi<Week>(i.user.id,'surveys')
  if(['mine','week','semana','mis-turnos'].includes(op)){
    const personal=op==='mine'||op==='mis-turnos'
    const shifts=personal?w.items.filter(s=>[s.primaryId,...s.backupIds].includes(i.user.id)):w.items
    const page=Math.min(shifts.length-1,Math.max(0,Number(parts[2])||0)),s=shifts[page]
    const nav=new ActionRowBuilder<ButtonBuilder>()
    if(page>0)nav.addComponents(btn('staff-survey:'+(personal?'mine':'week')+':'+(page-1),'Anterior'))
    if(page+1<shifts.length)nav.addComponents(btn('staff-survey:'+(personal?'mine':'week')+':'+(page+1),'Siguiente'))
    if(personal)nav.addComponents(btn('staff-survey:week','Ver semana'))
    if(w.sync?.url) nav.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(w.sync.url).setLabel('Abrir cartel'))
    const rows:any[]=nav.components.length?[nav]:[]
    if(s?.effectiveId===i.user.id && ['pending','confirmed'].includes(s.status))rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(btn('staff-survey:confirm:'+s.localDay+':'+s.revision,'Confirmar turno'),btn('staff-survey:request-cover:'+s.localDay+':'+s.revision,'Pedir relevo')))
    const content=s?describe(w,s)+(personal?'\n'+(s.publication?'Realizada por '+display(w,s.publication.authorId):s.effectiveId===i.user.id?'Te toca publicar':s.primaryId===i.user.id?'Titular':'Refuerzo del '+weekdays[s.weekday-1].toLowerCase()):''):'No tienes turnos esta semana.'
    return send(i,content.slice(0,1950),rows)
  }
  if(['confirm','request-cover'].includes(op)){
    await staffApi(i.user.id,'surveys/'+parts[2]+'/'+op,{revision:Number(parts[3])})
    return send(i,op==='confirm'?'Turno confirmado.':'Relevo solicitado.')
  }
  if(!rank.instructor)return send(i,'Se requiere Instructor o superior.')
  if(i.isChatInputCommand()){
    const weekday=i.options.getInteger('dia',true), s=w.items.find(day=>day.weekday===weekday)!
    if(!s)return send(i,'Ese día no está disponible en el reparto actual.')
    const selected=i.options.getUser('titular')
    if(selected&&!w.members.some(member=>member.id===selected.id))return send(i,'El titular debe ser un miembro del equipo.')
    const scope=op==='asignar'?'template':i.options.getString('alcance',true)
    const source=scope==='template'?w.templates.find(r=>r.weekday===weekday):s
    const d:Draft={_id:randomUUID(),actor:i.user.id,weekday,scope,localDay:s.localDay,action:op==='cancelar'?'cancel':'assign',
      revision:source?.revision||0,primaryId:i.options.getUser('titular')?.id||source?.primaryId||null,backupIds:source?.backupIds||[],expiresAt:new Date(Date.now()+900000)}
    await drafts().createIndex({expiresAt:1},{expireAfterSeconds:0})
    await drafts().insertOne(d)
    return draftCard(i,d,w)
  }
  const d=await drafts().findOne({_id:parts[2],actor:i.user.id,expiresAt:{$gt:new Date()}})
  if(!d)return send(i,'El formulario ha caducado. Abre de nuevo el turno.')
  if(op==='save'){
    const template=d.scope==='template'
    const value=d.action==='cancel'?{primaryId:null,backupIds:[]}:{primaryId:d.primaryId,backupIds:d.backupIds}
    await staffApi(i.user.id,template?'surveys/templates/'+d.weekday:'surveys/'+d.localDay+'/'+d.action,{...value,revision:d.revision},template?'PUT':'POST')
    await drafts().deleteOne({_id:d._id})
    return i.editReply({content:'Reparto actualizado. '+(w.sync?.url||'El cartel está pendiente de sincronización.'),components:[]})
  }
  if(!i.isAnySelectMenu())return
  if(op==='primary')d.primaryId=i.values[0]
  if(op==='backups')d.backupIds=[...d.backupIds.filter(id=>i.values.includes(id)),...i.values.filter(id=>!d.backupIds.includes(id))]
  if(op==='first')d.backupIds=[i.values[0],...d.backupIds.filter(id=>id!==i.values[0])]
  d.backupIds=d.backupIds.filter(id=>id!==d.primaryId)
  await drafts().updateOne({_id:d._id},{$set:{primaryId:d.primaryId,backupIds:d.backupIds}})
  return draftCard(i,d,w)
}
