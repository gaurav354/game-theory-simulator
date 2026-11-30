export const sleep = ms => new Promise(r => setTimeout(r, ms));
export function client(base){
  const mk = (token) => async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{}) }, body: body?JSON.stringify(body):undefined });
    let d = {}; const txt = await r.text(); try{ d = JSON.parse(txt) }catch{ d = { _raw: txt.slice(0,80) } }
    return { status: r.status, ...d };
  };
  return { anon: mk(''), as: mk };
}
let pass=0, fail=0; export const results=[];
export function check(name, cond, extra=''){ (cond?pass++:fail++); results.push([cond,name,extra]); console.log((cond?'  PASS ':'  FAIL ')+name+(extra?'  → '+extra:'')); }
export const summary=()=>{ console.log(`\n${pass} passed, ${fail} failed`); return fail };
export async function setup(base, tag, nStudents=5){
  const c = client(base), anon=c.anon;
  const p = await anon('POST','/api/auth/register',{role:'professor',email:`prof-${tag}@x.edu`});
  const P = c.as(p.token); const code = p.invitation_code;
  const S=[];
  for(let i=1;i<=nStudents;i++){
    const r = await anon('POST','/api/auth/register',{role:'student',email:`s${i}-${tag}@x.edu`,roll_number:`R${tag}${i}`,workspace_code:code});
    S.push({ api:c.as(r.token), user:r.user });
  }
  return { c, P, S, code, prof:p };
}
