"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Comment = {id:string;review_id:string;parent_comment_id:string|null;body:string;created_at:string;author_name:string;image_urls:string[]};
type Review = {id:string;rating:number;title:string;body:string;created_at:string;author_name:string;image_urls:string[]};
type Props = {platformId:string;reviews:Review[];comments:Comment[];signedIn:boolean;verified:boolean;ownReviewExists:boolean};

const BUCKET="platform-review-images";
const MAX_IMAGES=4;
const MAX_BYTES=5*1024*1024;
const allowed=new Set(["image/jpeg","image/png","image/webp"]);

export function PlatformReviews({platformId,reviews,comments,signedIn,verified,ownReviewExists}:Props){
 const [rating,setRating]=useState("5"),[title,setTitle]=useState(""),[body,setBody]=useState("");
 const [reviewFiles,setReviewFiles]=useState<File[]>([]);
 const [commentBody,setCommentBody]=useState<Record<string,string>>({});
 const [commentFiles,setCommentFiles]=useState<Record<string,File[]>>({});
 const [replyTo,setReplyTo]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const db=createClient();
 const children=useMemo(()=>{const m=new Map<string,Comment[]>();for(const c of comments){const k=c.parent_comment_id??c.review_id;if(!m.has(k))m.set(k,[]);m.get(k)!.push(c);}return m;},[comments]);
 async function upload(files:File[],userId:string){
  const paths:string[]=[];
  for(const file of files){
   if(!allowed.has(file.type)||file.size>MAX_BYTES)throw new Error("图片仅支持 JPG、PNG、WebP，单张不超过 5MB。");
   const path=userId+"/"+crypto.randomUUID()+"."+({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp"} as Record<string,string>)[file.type];
   const {error}=await db.storage.from(BUCKET).upload(path,file,{contentType:file.type,upsert:false});
   if(error)throw error;paths.push(path);
  }
  return paths;
 }
 async function submitReview(e:React.FormEvent){
  e.preventDefault();setBusy(true);setMessage("");
  try{
   const {data:{user},error:userError}=await db.auth.getUser();if(userError)throw userError;
   if(!user||!user.email_confirmed_at)throw new Error("请先登录并完成邮箱验证。");
   const image_paths=await upload(reviewFiles,user.id);
   const {error}=await db.from("platform_reviews").insert({platform_id:platformId,author_id:user.id,rating:Number(rating),title:title.trim(),body:body.trim(),image_paths,status:"pending"});
   if(error)throw error;
   setTitle("");setBody("");setReviewFiles([]);setMessage("评价已提交，审核通过后公开显示。");
  }catch(err){setMessage(err instanceof Error?err.message:"提交失败，请稍后重试。");}finally{setBusy(false);}
 }
 async function submitComment(reviewId:string,parentId:string|null){
  setBusy(true);setMessage("");
  try{
   const {data:{user},error:userError}=await db.auth.getUser();if(userError)throw userError;
   if(!user||!user.email_confirmed_at)throw new Error("请先登录并完成邮箱验证。");
   const text=(commentBody[parentId??reviewId]||"").trim();if(!text)throw new Error("请填写回复内容。");
   const image_paths=await upload(commentFiles[parentId??reviewId]||[],user.id);
   const {error}=await db.from("platform_review_comments").insert({review_id:reviewId,parent_comment_id:parentId,author_id:user.id,body:text,image_paths,status:"pending"});
   if(error)throw error;
   setCommentBody(v=>({...v,[parentId??reviewId]:""}));setCommentFiles(v=>({...v,[parentId??reviewId]:[]}));setReplyTo(null);
   setMessage("回复已提交，审核通过后公开显示。");
  }catch(err){setMessage(err instanceof Error?err.message:"回复失败，请稍后重试。");}finally{setBusy(false);}
 }
 function images(files:string[]){return files.map(src=><a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="用户上传的评价图片" loading="lazy" style={{width:112,height:88,objectFit:"cover",borderRadius:8,margin:"6px 8px 0 0"}}/></a>);}
 function composer(reviewId:string,parentId:string|null){
  const key=parentId??reviewId;
  return <div className="form" style={{marginTop:12}}>
   <textarea rows={3} maxLength={10000} placeholder={parentId?"回复这条评论…":"写下你的评论…"} value={commentBody[key]||""} onChange={e=>setCommentBody(v=>({...v,[key]:e.target.value}))}/>
   <label>添加图片（最多 4 张，单张 5MB）<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>setCommentFiles(v=>({...v,[key]:Array.from(e.target.files||[]).slice(0,MAX_IMAGES)}))}/></label>
   <button className="btn" type="button" disabled={busy||!verified} onClick={()=>submitComment(reviewId,parentId)}>{busy?"提交中…":"提交评论"}</button>
  </div>;
 }
 function renderComments(reviewId:string,parentId:string|null=null,depth=0):React.ReactNode{
  const list=children.get(parentId??reviewId)||[];
  return list.map(c=><div key={c.id} className="card" style={{marginTop:10,marginLeft:depth?18:0}}>
   <strong>{c.author_name}</strong><small className="muted"> · {new Date(c.created_at).toLocaleString("zh-CN")}</small><p>{c.body}</p>{images(c.image_urls)}
   {depth<4&&signedIn&&verified&&<button type="button" className="btn btn-secondary" onClick={()=>setReplyTo(replyTo===c.id?null:c.id)}>回复</button>}
   {replyTo===c.id&&composer(reviewId,c.id)}
   {renderComments(reviewId,c.id,depth+1)}
  </div>);
 }
 return <section className="card">
  <h2>用户评价与讨论 / Reviews & Discussion</h2>
  <p className="muted">用户体验分享不代表平台事实。所有评价、评论和图片均需审核后公开；请勿上传身份证件、账户资料或其他隐私信息。</p>
  {message&&<p role="status" className="notice">{message}</p>}
  {!signedIn&&<p className="muted">登录并完成邮箱验证后即可评价和评论。</p>}
  {signedIn&&!verified&&<p className="muted">请先完成邮箱验证后再参与讨论。</p>}
  {signedIn&&verified&&!ownReviewExists&&<form className="form" onSubmit={submitReview}>
   <h3>发表平台评价</h3>
   <label>评分 <select value={rating} onChange={e=>setRating(e.target.value)}><option value="5">5 分</option><option value="4">4 分</option><option value="3">3 分</option><option value="2">2 分</option><option value="1">1 分</option></select></label>
   <label>标题<input required minLength={3} maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>
   <label>评价内容<textarea required minLength={5} maxLength={10000} rows={5} value={body} onChange={e=>setBody(e.target.value)}/></label>
   <label>添加图片（最多 4 张，JPG/PNG/WebP，单张不超过 5MB）<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>setReviewFiles(Array.from(e.target.files||[]).slice(0,MAX_IMAGES))}/></label>
   <button className="btn" disabled={busy}>{busy?"提交中…":"提交评价审核"}</button>
  </form>}
  {ownReviewExists&&<p className="muted">你已提交过该平台的评价。每位用户每个平台限一条评价。</p>}
  <div>{reviews.length===0&&<p className="muted">暂无已审核评价。</p>}
   {reviews.map(r=><article key={r.id} className="card" style={{marginTop:14}}>
    <div><strong>{r.title}</strong><span className="tag" style={{marginLeft:10}}>{r.rating}/5</span></div>
    <p className="muted">{r.author_name} · {new Date(r.created_at).toLocaleString("zh-CN")}</p><p>{r.body}</p>{images(r.image_urls)}
    {signedIn&&verified&&<button type="button" className="btn btn-secondary" onClick={()=>setReplyTo(replyTo===r.id?null:r.id)}>评论这条评价</button>}
    {replyTo===r.id&&composer(r.id,null)}
    {renderComments(r.id)}
   </article>)}
  </div>
 </section>;
}
