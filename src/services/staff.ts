import mongoose from 'mongoose'
import { internalApiKey, tsApiUrl, guildId } from '../config/env'
import { staffChannels, BUMP_COVERAGE_START } from '../config/staffChannels'
import {
  type Client,
  type GuildMember,
  type Message,
  type PartialMessage,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type ChatInputCommandInteraction
} from 'discord.js'
import { getGuildConfig } from './guild'
import { staffRank } from './permissions'

// API interna

export async function staffApi<T>(actor:string|null, path:string, body?:object, method=body?'POST':'GET'):Promise<T> {
  if (!internalApiKey) throw new Error('Falta INTERNAL_API_KEY.')
  const prefix=actor?'/api/panel/workspace/':'/api/internal/staff/'
  const res=await fetch(tsApiUrl.replace(/\/+$/,'')+prefix+path,{method,headers:{'Content-Type':'application/json',
    'x-internal-key':internalApiKey,'x-staff-guild':staffChannels.guild,...(actor?{'x-discord-id':actor}:{})},signal:AbortSignal.timeout(10000),
    ...(body?{body:JSON.stringify(body)}:{})})
  const result=await res.json() as T & {error?:string}
  if (!res.ok) throw new Error(result.error || 'Servicio de operaciones no disponible.')
  return result
}

// Actividad y periodo de prueba

const madrid = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' })
const DAY = 86_400_000

export async function countStaffMessage(member: GuildMember, timestamp: number, messageId: string) {
  if (member.guild.id !== guildId || member.user.bot) return
  const { staffRoleIds } = await getGuildConfig()
  if (!staffRoleIds.some(id => member.roles.cache.has(id))) return
  const day = madrid.format(timestamp)
  const daily = mongoose.connection.collection<{ _id: string; day: string; userId: string; guildId: string; messages: number; seen: string[] }>('staff_daily')
  const key = { _id: [guildId, member.id, day].join(':'), seen: { $ne: messageId } }
  const update = { $inc: { messages: 1 }, $addToSet: { seen: messageId }, $setOnInsert: { guildId, userId: member.id, day } }
  try {
    await daily.updateOne(key, update, { upsert: true })
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error
    // A replay or a concurrent first message may find the day's document already created.
    await daily.updateOne(key, update)
  }
}

export function hasTrialRole(member: GuildMember) {
  return member.roles.cache.some(role => process.env.STAFF_TRIAL_ROLE_ID
    ? role.id === process.env.STAFF_TRIAL_ROLE_ID
    : role.name.toLocaleLowerCase('es').includes('staff en pruebas'))
}

export async function updateTrial(member: Pick<GuildMember, 'guild' | 'user' | 'id'>, active: boolean, now = Date.now(), observed = false) {
  if (member.guild.id !== guildId || member.user.bot) return
  const trials = mongoose.connection.collection<{ _id: string; start: Date; deadline: Date; guildId: string; userId: string; closedAt?: Date|null; history?: object[] }>('staff_trials')
  const key = { _id: guildId + ':' + member.id }
  if (!active) {
    await trials.updateOne({ ...key, closedAt:null }, { $set: {closedAt:new Date(now)} })
    return
  }
  const previous=await trials.findOne({...key,closedAt:{$type:'date'}})
  if(previous){
    await trials.updateOne({...key,closedAt:previous.closedAt},{$push:{history:{start:previous.start,deadline:previous.deadline,closedAt:previous.closedAt}},$unset:{closedAt:1,reason:1,by:1},$set:{observed,start:new Date(now),deadline:new Date(now+14*DAY)}})
    return
  }
  await trials.updateOne(key, { $setOnInsert: {
    guildId, userId: member.id, observed, start: new Date(now), deadline: new Date(now + 14 * DAY)
  } }, { upsert: true })
}

export async function recordContribution(guild: GuildMember['guild'], userId: string, kind: 'bumps' | 'alliances' | 'affiliations' | 'associations' | 'renewals' | 'welcomes', sourceId: string, at = Date.now(), metadata:Record<string,unknown> = {}) {
  if (guild.id !== guildId) return
  const { staffRoleIds } = await getGuildConfig()
  const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null)
  if (!member || !staffRoleIds.some(id => member.roles.cache.has(id))) return
  const store=mongoose.connection.collection<any>('staff_contributions')
  if(kind==='bumps'){
    await store.updateOne({_id:'bumps:'+sourceId,guildId,userId,at:{$exists:false},manualDecision:{$exists:false}},
      {$set:{...metadata,sourceId,at:new Date(at),status:'credited'}})
  }
  await store.updateOne({ _id: kind + ':' + sourceId }, { $setOnInsert: { ...metadata,guildId, userId, day: madrid.format(at), kind,sourceId,at:new Date(at),status:'credited' } }, { upsert: true })
  if(kind==='bumps')await mongoose.connection.collection<any>('staff_source_health').updateOne({_id:guildId+':bumps'},{$setOnInsert:{guildId,kind,since:new Date(BUMP_COVERAGE_START)},$max:{lastSuccess:new Date(at)},$set:{error:''}},{upsert:true})
}

export async function reconcileTrials(client: Client) {
  const guild = await client.guilds.fetch(guildId)
  const observedAt = Date.now()
  const members = await guild.members.fetch()
  const active = members.filter(member => !member.user.bot && hasTrialRole(member))
  await Promise.all(active.map(member => updateTrial(member, true, observedAt, true)))
  await mongoose.connection.collection('staff_trials').updateMany({
    guildId, closedAt:null, userId: { $nin: [...active.keys()] }, start: { $lt: new Date(observedAt) }
  }, { $set: {closedAt:new Date(observedAt)} })
}

// Contribuciones y fuentes

const db=()=>mongoose.connection.db!
const entries=()=>db().collection<any>('staff_contributions')
const joins=()=>db().collection<any>('staff_joins')
const day=(at:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid'}).format(at)
export const ingestion=()=>process.env.STAFF_INGEST_ENABLED==='1'
export function templateServer(content:string) {
  if(/(?:cómo (?:se )?hac|paso \d|abre un ticket|nuestra plantilla|ejemplo de plantilla)/i.test(content))return null
  const invite=content.match(/(?:https?:\/\/)?(?:discord\.gg\/|discord\.com\/invite\/)([\w-]{2,})/i)
  const lines=content.trim().split(/\r?\n/).filter(s=>s.trim())
  if(!invite||lines.length<3||content.replace(/https?:\/\/\S+/g,'').length<35)return null
  return invite[1]
}
const welcome=/\b(bienvenid[oa]s?|bienvenid[oa]s? al servidor|welcome)\b/i
export async function joinObserved(member:GuildMember,welcomeId?:string) {
  if(!ingestion()||member.guild.id!==staffChannels.guild||member.user.bot)return
  const at=member.joinedAt||new Date(), key=member.id+':'+(+at)
  await joins().updateOne({_id:key},{$setOnInsert:{guildId:staffChannels.guild,userId:member.id,at,day:day(at)},...(welcomeId?{$set:{welcomeId}}:{})},{upsert:true})
}
export async function sourceSeen(kind:string,at=new Date()){
  await db().collection<any>('staff_source_health').updateOne({_id:staffChannels.guild+':'+kind},{$setOnInsert:{guildId:staffChannels.guild,kind,since:at},$set:{lastSuccess:at,error:''}},{upsert:true})
}
async function staffMember(m:Message){
  return !!m.member && (await getGuildConfig()).staffRoleIds.some(id=>m.member!.roles.cache.has(id))
}
async function save(m:Message,kind:string,identity:string,metadata:Record<string,unknown>={},historical=false){
  const key=kind+':'+identity, row=await entries().findOne({_id:key})
  const fresh=await staffMember(m)
  if(!fresh && !m.webhookId && !historical)return
  const status=historical||m.webhookId?'review':'credited'
  const value={guildId:staffChannels.guild,userId:m.author.id,kind,day:day(m.createdAt),sourceId:m.id,channelId:m.channelId,at:m.createdAt,rule:kind+'-v1',...metadata}
  try{await entries().updateOne({_id:key},{$addToSet:{sourceIds:m.id},$setOnInsert:{...value,status}},{upsert:true})}
  catch(e){if((e as {code:number}).code!==11000)throw e;await entries().updateOne({_id:key},{$addToSet:{sourceIds:m.id}})}
  if(row?.status==='revoked'&&!row.manualDecision)await entries().updateOne({_id:key,manualDecision:{$exists:false}},{$set:{...value,status}})
  await sourceSeen(kind)
}
export async function captureSignal(m:Message,historical=false) {
  if(!ingestion()||m.guildId!==staffChannels.guild||m.author.bot&&!m.webhookId||m.flags.has(MessageFlags.IsCrosspost))return
  const partnership=m.channelId===staffChannels.alliances?'alliances':m.channelId===staffChannels.affiliations?'affiliations':''
  if(partnership) {
    const server=templateServer(m.content)
    if(!server || (partnership==='affiliations'&&!/@everyone\b/.test(m.content)))return
    await save(m,partnership,[staffChannels.guild,server,day(m.createdAt)].join(':'),{server},historical)
  } else if(m.channelId===staffChannels.general && !m.webhookId && welcome.test(m.content) && !/de vuelta|otra vez|^\s*>/i.test(m.content)){
    const ids=[...m.mentions.users.keys()]
    const matches=await joins().find({guildId:staffChannels.guild,at:{$lte:m.createdAt,$gte:new Date(m.createdTimestamp-86400000)},
      $or:[{userId:{$in:ids}},{welcomeId:m.reference?.messageId||'-'}]}).toArray()
    for(const joined of matches)await save(m,'welcomes',[m.author.id,joined._id].join(':'),{joinId:joined._id},historical)
  }
}
export async function observeDue(associationId:string,due:Date) {
  if(!ingestion())return
  const cycle=day(due),key=associationId+':'+cycle
  await db().collection<any>('staff_renewal_cycles').updateOne({_id:key},{$setOnInsert:{guildId:staffChannels.guild,associationId,due,cycle,observedAt:new Date()}},{upsert:true})
}
export async function renewal(m:Message,association:{id:string;nextRenovationDate:Date;staffEncargadoId:string|null}) {
  if(!ingestion()||m.guildId!==staffChannels.guild||m.author.bot)return
  if(day(association.nextRenovationDate)<=day(m.createdAt))await observeDue(association.id,association.nextRenovationDate)
  if(!templateServer(m.content)||!await staffMember(m))return
  const receipt=await db().collection<any>('staff_renewal_sources').findOneAndUpdate({_id:m.id},{$setOnInsert:{guildId:staffChannels.guild,associationId:association.id,due:association.nextRenovationDate}},{upsert:true,returnDocument:'after'})
  const due=new Date(receipt!.due)
  await observeDue(association.id,due)
  await save(m,'renewals',association.id+':'+day(due),{associationId:association.id,responsibleId:association.staffEncargadoId,due,cycle:day(due),onTime:day(m.createdAt)<=day(due)})
}
export async function retireSource(m:Message|PartialMessage) {
  if(!ingestion()||m.guildId!==staffChannels.guild)return
  const rows=await entries().find({guildId:staffChannels.guild,sourceIds:m.id}).toArray()
  for(const r of rows){
    await entries().updateOne({_id:r._id},{$pull:{sourceIds:m.id} as any})
    await entries().updateOne({_id:r._id,'sourceIds.0':{$exists:false},manualDecision:{$exists:false}},{$set:{status:'revoked',withdrawn:true}})
  }
}
export async function updateSource(m:Message|PartialMessage) {
  if(!ingestion()||m.guildId!==staffChannels.guild||![staffChannels.general,staffChannels.alliances,staffChannels.affiliations].some(id=>m.channelId===id))return
  const msg=m.partial?await m.fetch():m
  await retireSource(msg)
  await captureSignal(msg)
}

// Ausencias

const sources=()=>mongoose.connection.db!.collection<any>('staff_absence_receipts')
export function parseAbsence(content:string) {
  const clean=content.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\ufe0f_*~`]/g,'').trim()
  if(!/parte\s+de\s+inactividad/i.test(clean))return null
  const duration=clean.match(/duraci[oó]n\s*:\s*([^\r\n]*)/i)?.[1]?.trim()||''
  const reason=clean.match(/motivo\s*:\s*([^\r\n]*)/i)?.[1]?.trim()||''
  const dates=duration.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*[-–—]\s*(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  const iso=(d:string,m:string,y:string)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0')
  const valid=(s:string)=>!Number.isNaN(Date.parse(s+'T12:00Z'))&&new Date(s+'T12:00Z').toISOString().slice(0,10)===s
  const start=dates?iso(dates[1],dates[2],dates[3]):'',end=dates?iso(dates[4],dates[5],dates[6]):''
  return {duration,reason,start,end,valid:!!dates&&valid(start)&&valid(end)&&start<=end}
}
export async function ingestAbsence(msg:Message|PartialMessage) {
  if(process.env.STAFF_INGEST_ENABLED!=='1'||msg.guildId!==staffChannels.guild||msg.channelId!==staffChannels.absences)return
  const m=msg.partial?await msg.fetch():msg
  if(m.author.bot || !m.guild || !m.member)return
  const parsed=parseAbsence(m.content)
  if(!parsed || !(await staffRank({guild:m.guild,user:m.author})).staff)return
  const time=m.editedTimestamp||m.createdTimestamp
  const old=await sources().findOne({_id:m.id})
  if(old?.time>=time)return
  let content='Revisa las fechas del parte antes de activar la ausencia.',recordId=old?.recordId
  if(parsed.valid) {
    const result=await staffApi<{_id:string}>(m.author.id,'absences',{...parsed,messageId:m.id,sourceTime:time})
    content='Ausencia registrada del '+parsed.start+' al '+parsed.end+' (ambos incluidos).'
    recordId=result._id
  }
  const components=parsed.valid?[]:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('absence-fix:'+m.id).setStyle(ButtonStyle.Primary).setLabel('Corregir fechas'))]
  const reply=old?.ack?await m.channel.messages.fetch(old.ack).catch(()=>null):null
  const body={content,components,allowedMentions:{parse:[] as never[],repliedUser:false}}
  const ack=reply?await reply.edit(body):await m.reply({...body,nonce:m.id,enforceNonce:true})
  await sources().updateOne({_id:m.id},{$set:{guildId:staffChannels.guild,userId:m.author.id,recordId,time,ack:ack.id}},{upsert:true})
}
export async function deletedAbsence(msg:Message|PartialMessage) {
  if(process.env.STAFF_INGEST_ENABLED!=='1'||msg.guildId!==staffChannels.guild || msg.channelId!==staffChannels.absences)return
  const receipt=await sources().findOne({_id:msg.id})
  if(!receipt?.recordId)return
  const {items}=await staffApi<{items:{_id:string;revision:number}[]}>(receipt.userId,'absences')
  const row=items.find(a=>a._id===receipt.recordId)
  if(row)await staffApi(receipt.userId,'absences/'+row._id+'/source-deleted',{revision:row.revision})
}
export async function correctAbsence(i:ButtonInteraction|ModalSubmitInteraction) {
  const id=i.customId.split(':')[1]
  if(i.guildId!==staffChannels.guild || i.channelId!==staffChannels.absences || !(await staffRank(i)).staff)return i.reply({content:'Parte no disponible.',flags:MessageFlags.Ephemeral})
  const original=await i.channel?.messages.fetch(id).catch(()=>null)
  if(!original ||original.author.id!==i.user.id)return i.reply({content:'Solo el autor puede corregir estas fechas.',flags:MessageFlags.Ephemeral})
  const parsed=parseAbsence(original.content)
  if(i.isButton()){
    const field=new TextInputBuilder().setCustomId('duration').setLabel('Desde dd/mm/aaaa hasta dd/mm/aaaa (con guion)').setStyle(TextInputStyle.Short).setRequired(true).setValue(parsed?.duration.slice(0,80)||'')
    return i.showModal(new ModalBuilder().setCustomId('absence-fix:'+id).setTitle('Corregir fechas').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field)))
  }
  const fix=parseAbsence('PARTE DE INACTIVIDAD\nDuración: '+i.fields.getTextInputValue('duration'))
  if(!fix?.valid)return i.reply({content:'Comprueba ambos días, meses y años.',flags:MessageFlags.Ephemeral})
  const record=await staffApi<{_id:string}>(i.user.id,'absences',{start:fix.start,end:fix.end,reason:parsed?.reason||'',messageId:id,sourceTime:Date.now()})
  await sources().updateOne({_id:id},{$set:{recordId:record._id}})
  return i.reply({content:'Ausencia registrada del '+fix.start+' al '+fix.end+'.',flags:MessageFlags.Ephemeral})
}

// Notas

export async function readNotes(i:ChatInputCommandInteraction|ButtonInteraction,member:string,cursor=''){
  await i.deferReply({flags:MessageFlags.Ephemeral})
  if(!(await staffRank(i)).staff)return i.editReply('Se requiere un rol de staff de TS.')
  const page=await staffApi<{items:{actor:string;at:string;text:string}[];next?:string}>(i.user.id,'tracking/members/'+member+'/notes?limit=2&cursor='+encodeURIComponent(cursor))
  const row=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Abrir ficha').setURL('https://panel.tscommunity.es/seguimiento?miembro='+member))
  if(page.next)row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Anteriores').setCustomId('staff-notes:'+member+':'+page.next))
  await i.editReply({content:page.items.map(n=>n.actor+' · <t:'+Math.floor(Date.parse(n.at)/1000)+':f>\n'+n.text).join('\n\n')||'Sin observaciones compartidas.',components:[row],allowedMentions:{parse:[]}})
}
