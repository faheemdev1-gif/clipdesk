import {createApp,loadConfig} from '../src/server.mjs';
let instance;
export default {
 async fetch(request){
  try{
   // Avoid initialization at build time. Share a small pool within each warm instance.
   if(!instance)instance=createApp(loadConfig()).catch(e=>{instance=undefined;throw e;});
   return await (await instance).handler(request);
  }catch(error){
   // Never log a database URL, password, or other credentials.
   console.error('Clipdesk startup failed:',error.name,error.code||'');
   return Response.json({error:'Clipdesk could not initialize. Check DATABASE_URL, ADMIN_PASSWORD, DEMO_MODE and Vercel Runtime Logs.'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
 }
};
