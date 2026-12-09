// A model cannot outlive its owning runtime and overlap a restarted model.
import {spawn} from 'node:child_process';
const [bin,...args]=process.argv.slice(2);if(!bin)process.exit(2);
const child=spawn(bin,args,{stdio:['ignore','inherit','inherit'],detached:true});let stopped=false;
function stop(){if(stopped)return;stopped=true;try{process.kill(-child.pid,'SIGTERM');}catch{}setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}process.exit(143);},2000).unref();}
process.stdin.resume();process.stdin.on('end',stop);process.on('SIGTERM',stop);process.on('SIGINT',stop);
child.on('error',()=>process.exit(127));child.on('close',code=>process.exit(code??1));
