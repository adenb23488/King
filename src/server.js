import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { Chess } from 'chess.js';
import { PrismaClient } from '@prisma/client';

const app=express(), server=http.createServer(app), prisma=new PrismaClient();
const origins=(process.env.CLIENT_ORIGIN||'http://localhost:5500').split(',');
app.use(helmet()); app.use(cors({origin:origins,credentials:true})); app.use(express.json());
const io=new Server(server,{cors:{origin:origins,credentials:true}});
const JWT_SECRET=process.env.JWT_SECRET;
if(!JWT_SECRET) throw new Error('JWT_SECRET is required');
const games=new Map(), queues=new Map();
const sign=u=>jwt.sign({sub:u.id,username:u.username},JWT_SECRET,{expiresIn:'7d'});
function auth(req,res,next){try{req.user=jwt.verify((req.headers.authorization||'').replace(/^Bearer /,''),JWT_SECRET);next()}catch{res.status(401).json({error:'Authentication required'})}}
app.get('/health',(_req,res)=>res.json({ok:true,service:'Kingside Multiplayer'}));
app.post('/api/auth/register',async(req,res)=>{try{const {username,email,password}=req.body;if(!/^[A-Za-z0-9_]{3,16}$/.test(username||'')||!/^\S+@\S+\.\S+$/.test(email||'')||(password||'').length<10)return res.status(400).json({error:'Use a 3–16 character username, valid email and password of at least 10 characters.'});const hash=await bcrypt.hash(password,12);const user=await prisma.user.create({data:{username,email:email.toLowerCase(),passwordHash:hash}});res.status(201).json({token:sign(user),user:{id:user.id,username:user.username,rating:user.rating}})}catch(e){res.status(409).json({error:'Username or email may already be registered.'})}});
app.post('/api/auth/login',async(req,res)=>{const user=await prisma.user.findUnique({where:{email:(req.body.email||'').toLowerCase()}});if(!user||!await bcrypt.compare(req.body.password||'',user.passwordHash))return res.status(401).json({error:'Invalid email or password'});res.json({token:sign(user),user:{id:user.id,username:user.username,rating:user.rating}})});
app.get('/api/me',auth,async(req,res)=>{const u=await prisma.user.findUnique({where:{id:req.user.sub},select:{id:true,username:true,rating:true,gamesPlayed:true,wins:true,losses:true,draws:true}});res.json(u)});
app.get('/api/leaderboard',async(_req,res)=>res.json(await prisma.user.findMany({orderBy:{rating:'desc'},take:100,select:{username:true,rating:true,wins:true,gamesPlayed:true}})));
app.post('/api/challenges',auth,async(req,res)=>{const id=crypto.randomUUID().slice(0,8);const game={id,white:req.user.sub,black:null,chess:new Chess(),status:'waiting',baseSeconds:Math.max(60,Math.min(3600,Number(req.body.baseSeconds)||300)),increment:Math.max(0,Math.min(30,Number(req.body.increment)||0)),clocks:{w:(Number(req.body.baseSeconds)||300)*1000,b:(Number(req.body.baseSeconds)||300)*1000},lastTick:Date.now(),chat:[]};games.set(id,game);res.status(201).json({id,inviteUrl:(process.env.PUBLIC_APP_URL||'http://localhost:5500')+'?challenge='+id})});
app.post('/api/matchmaking/join',auth,async(req,res)=>{const tc=String(req.body.timeControl||'5+0');let q=queues.get(tc)||[];const other=q.find(x=>x.userId!==req.user.sub);if(other){q=q.filter(x=>x!==other);const g=createGame(other.userId,req.user.sub,tc);queues.set(tc,q);res.json({status:'matched',gameId:g.id,color:'black'});}else{q.push({userId:req.user.sub});queues.set(tc,q);res.json({status:'queued'});}});
function createGame(w,b,tc){const [m,s]=tc.split('+').map(Number);const g={id:crypto.randomUUID().slice(0,8),white:w,black:b,chess:new Chess(),status:'active',baseSeconds:(m*60+s)*1000,increment:(s||0)*1000,clocks:{w:(m*60+s)*1000,b:(m*60+s)*1000},lastTick:Date.now(),chat:[]};games.set(g.id,g);return g}
io.use((socket,next)=>{try{socket.user=jwt.verify(socket.handshake.auth?.token,JWT_SECRET);next()}catch{next(new Error('Unauthorized'))}});
io.on('connection',socket=>{
 socket.on('game:join',({gameId})=>{const g=games.get(gameId);if(!g)return socket.emit('game:error',{error:'Game not found'});if(g.white!==socket.user.sub&&g.black!==socket.user.sub&&g.status!=='waiting')return socket.emit('game:error',{error:'Not a player in this game'});if(g.status==='waiting'&&g.white!==socket.user.sub){g.black=socket.user.sub;g.status='active'}socket.join(gameId);socket.emit('game:state',snapshot(g));io.to(gameId).emit('game:state',snapshot(g));});
 socket.on('game:move',({gameId,from,to,promotion})=>{const g=games.get(gameId);if(!g||g.status!=='active')return;const color=g.white===socket.user.sub?'w':g.black===socket.user.sub?'b':null;if(!color||g.chess.turn()!==color)return socket.emit('game:error',{error:'Not your turn'});try{const move=g.chess.move({from,to,promotion:promotion||'q'});g.clocks[color]=Math.max(0,g.clocks[color]-(Date.now()-g.lastTick))+g.increment;g.lastTick=Date.now();if(g.chess.isGameOver())g.status='finished';io.to(gameId).emit('game:state',snapshot(g));}catch{socket.emit('game:error',{error:'Illegal move'})}});
 socket.on('game:chat',({gameId,message})=>{const g=games.get(gameId);const msg=String(message||'').trim().slice(0,300);if(!g||!msg||!socket.rooms.has(gameId))return;const item={username:socket.user.username,message:msg,at:Date.now()};g.chat.push(item);io.to(gameId).emit('game:chat',item)});
});
function snapshot(g){return{id:g.id,fen:g.chess.fen(),pgn:g.chess.pgn(),turn:g.chess.turn(),status:g.status,white:g.white,black:g.black,clocks:g.clocks,chat:g.chat.slice(-50)}}
const port=process.env.PORT||3000;server.listen(port,()=>console.log('Kingside server listening on '+port));
