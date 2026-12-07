import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge";

export async function POST(request:NextRequest){
  const secret=process.env.TURNSTILE_SECRET_KEY;
  if(!secret)return NextResponse.json({error:"真人验证服务尚未配置。请稍后再试。"}, {status:503});
  let token="";
  try{const body=await request.json();token=typeof body?.token==="string"?body.token:"";}catch{}
  if(!token||token.length>2048)return NextResponse.json({error:"请先完成人机验证。"}, {status:400});

  const form=new URLSearchParams();
  form.set("secret",secret);
  form.set("response",token);
  const ip=request.headers.get("CF-Connecting-IP");
  if(ip)form.set("remoteip",ip);

  try{
    const response=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST",
      headers:{"content-type":"application/x-www-form-urlencoded"},
      body:form.toString(),
      signal:AbortSignal.timeout(8000),
    });
    if(!response.ok)return NextResponse.json({error:"真人验证服务暂时不可用，请稍后重试。"}, {status:503});
    const result=await response.json() as {success?:boolean;action?:string;hostname?:string;["error-codes"]?:string[]};
    if(!result.success||result.action!=="auth")return NextResponse.json({error:"真人验证未通过，请重新验证。"}, {status:403});
    const allowed=(process.env.TURNSTILE_ALLOWED_HOSTNAMES||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
    if(allowed.length&&!allowed.includes((result.hostname||"").toLowerCase()))return NextResponse.json({error:"验证域名不匹配。"}, {status:403});
    return NextResponse.json({ok:true});
  }catch{
    return NextResponse.json({error:"真人验证请求失败，请稍后重试。"}, {status:503});
  }
}
