/* Bộ dùng chung của kênh: tiện ích, nhãn kênh, phụ đề. Cần sẵn: S, CAPS, VideoScene, #root */
const P=VideoScene.prog,E=VideoScene.ease,L=VideoScene.lerp,$=id=>document.getElementById(id);
function el(p,cls,css,html){const d=document.createElement('div');if(cls)d.className=cls;d.style.cssText='position:absolute;box-sizing:border-box;'+css;if(html!=null)d.innerHTML=html;p.appendChild(d);return d}
const show=(n,on)=>{n.style.display=on?'':'none'};
/* mỗi hàm dưới tự ẩn phần tử trước giây s; rot giữ nguyên góc nghiêng */
function pop(n,t,s,from=.6,d=.2,rot=0){if(t<s){show(n,false);return}show(n,true);n.style.transform=`rotate(${rot}deg) scale(${L(from,1,E.outBack(P(t,s,d)))})`}
function rise(n,t,s,dy=70,d=.24,rot=0){if(t<s){show(n,false);return}show(n,true);const k=E.outCubic(P(t,s,d));n.style.transform=`translate(0,${L(dy,0,k)}px) rotate(${rot}deg)`;n.style.opacity=k}
function slam(n,t,s,rot=0,from=1.7){if(t<s){show(n,false);return}show(n,true);n.style.transform=`rotate(${rot}deg) scale(${L(from,1,E.outCubic(P(t,s,.13)))})`}
/* rung khung sau các mốc va chạm: trả {x,y} px */
function shake(t,hits,amp=9){let x=0,y=0;for(const h of hits){const k=(t-h)/.25;if(k>=0&&k<1){x=Math.sin(k*26)*amp*(1-k);y=Math.cos(k*21)*amp*.6*(1-k)}}return{x,y}}
/* cảnh nối nhau: scenes=[{d:node,s:bắt đầu,e:kết thúc}]; cảnh mới trượt phủ lên cảnh cũ nên không bao giờ hở khung trống */
function stage(scenes,t,dx=1080){for(const p of scenes){const on=t>=p.s&&t<p.e+.26;show(p.d,on);if(!on)continue;const i=p.s<=0?1:E.outCubic(P(t,p.s,.26));p.d.style.transform=`translate(${(1-i)*dx}px,0)`;p.d.style.zIndex=t<p.s+.3?2:1}}
function brand(){el($('root'),'','left:54px;top:172px;width:330px;height:84px;background:#141414;color:#E9E6DF;font:900 54px/84px Montserrat,sans-serif;letter-spacing:2px;text-align:center;box-shadow:6px 8px 0 rgba(0,0,0,.45);transform:rotate(-2deg);z-index:50',__NHAN__)}
let _cap,_capt;
function captions(){_cap=el($('root'),'','left:54px;width:896px;top:1424px;height:110px;display:flex;align-items:center;justify-content:center;z-index:60');_capt=document.createElement('span');_capt.style.cssText="display:inline-block;background:#141414;color:#E9E6DF;white-space:nowrap;font:800 54px/1.35 'Be Vietnam Pro',sans-serif;padding:10px 30px;box-shadow:8px 8px 0 #E8461E";_cap.appendChild(_capt)}
function drawCaption(t){const c=CAPS.find(c=>t>=c[0]&&t<c[1]);_cap.style.display=c?'flex':'none';if(c){_capt.textContent=c[2];_capt.style.transform=`scale(${c[0]<.1?1:L(1.1,1,P(t,c[0],.1))})`}}
