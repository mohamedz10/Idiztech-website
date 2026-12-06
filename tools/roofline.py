# Usage : python3 tools/roofline.py  -> écrit roofs.svg, à coller dans <div class="scene"> de index.html
# Draws a Brussels roofline (stepped and bell gables, mansards, a town-hall spire) as one ink SVG.
import random
random.seed(7)
W,H=1600,360
B=H  # baseline

def r(v): return round(v,1)

def windows(x0,x1,top,floors,cols,ww=10,wh=16):
    d=[];lit=[]
    bw=x1-x0
    gap=(bw-cols*ww)/(cols+1)
    for f in range(floors):
        y=B-30-f*34-wh
        if y<top+10: break
        for c in range(cols):
            x=x0+gap+c*(ww+gap)
            d.append(f"M{r(x)} {r(y)}h{ww}v{wh}h-{ww}z")
            lit.append((x,y))
    return d,lit

def stepped(x0,w,h,steps):
    top=B-h; ghalf=w/2; sw=ghalf/(steps+0.6); sh=14
    p=[f"M{r(x0)} {B}V{r(top)}"]
    x=x0;y=top
    for i in range(steps):
        y-=sh; p.append(f"V{r(y)}"); x+=sw; p.append(f"H{r(x)}")
    y-=sh; p.append(f"V{r(y)}"); x2=x0+w-(x-x0); p.append(f"H{r(x2)}")
    x=x2
    for i in range(steps):
        p.append(f"V{r(y+sh)}"); y+=sh; x+=sw; p.append(f"H{r(x)}")
    p.append(f"V{r(top)}V{B}")
    peak=top-sh*(steps+1)
    return "".join(p), top, peak

def bell(x0,w,h):
    top=B-h; x1=x0+w; cx=x0+w/2; pk=top-w*0.55
    p=f"M{r(x0)} {B}V{r(top)}C{r(x0)} {r(top-w*.3)} {r(cx-w*.22)} {r(top-w*.2)} {r(cx-w*.14)} {r(pk+8)}V{r(pk)}H{r(cx+w*.14)}V{r(pk+8)}C{r(cx+w*.22)} {r(top-w*.2)} {r(x1)} {r(top-w*.3)} {r(x1)} {r(top)}V{B}"
    return p, top, pk

def mansard(x0,w,h):
    top=B-h; x1=x0+w; rt=top-26
    p=f"M{r(x0)} {B}V{r(top)}H{r(x0-4)}L{r(x0+10)} {r(rt)}H{r(x1-10)}L{r(x1+4)} {r(top)}H{r(x1)}V{B}"
    # chimney
    cx=x0+w/2-6
    p+=f"M{r(cx)} {r(rt)}v-18h12v18"
    return p, top, rt

def spire(x0):
    w=70; h=200; top=B-h; x1=x0+w; cx=x0+w/2
    p=f"M{r(x0)} {B}V{r(top)}H{r(x1)}V{B}"
    # gallery and octagonal stages
    p+=f"M{r(x0-6)} {r(top)}h{w+12}"
    p+=f"M{r(x0+10)} {r(top)}V{r(top-40)}H{r(x1-10)}V{r(top)}"
    p+=f"M{r(x0+16)} {r(top-40)}V{r(top-70)}H{r(x1-16)}V{r(top-40)}"
    p+=f"M{r(x0+22)} {r(top-70)}L{r(cx)} {r(top-150)}L{r(x1-22)} {r(top-70)}"
    p+=f"M{r(cx)} {r(top-150)}v-14"
    # tall lancets
    for i in range(3):
        xx=x0+14+i*16
        p+=f"M{r(xx)} {r(B-24)}V{r(B-90)}a5 5 0 0 1 10 0V{r(B-24)}z"
    p+=f"M{r(x0+28)} {r(top-14)}h14v-18h-14z"
    return p, top-164

def row(start,end,hmin,hmax,cls,lit_n,with_spire=None):
    shapes=[];wins=[];lits=[]
    x=start
    while x<end:
        if with_spire and abs(x-with_spire)<60:
            p,_=spire(x); shapes.append(p); x+=70; with_spire=None; continue
        t=random.choices(["step","bell","mans"],[5,2,3])[0]
        w=random.choice([64,72,80,88,96,112]) if t!="mans" else random.choice([120,136,152])
        h=random.randint(hmin,hmax)
        if t=="step":
            p,top,pk=stepped(x,w,h,random.choice([3,4,5]))
            shapes.append(p); gx=x+w/2-5
            wins.append(f"M{r(gx)} {r(top-28)}h10v14h-10z")
        elif t=="bell":
            p,top,pk=bell(x,w,h); shapes.append(p)
            wins.append(f"M{r(x+w/2-5)} {r(top-24)}h10v14h-10z")
        else:
            p,top,rt=mansard(x,w,h); shapes.append(p)
            for dx in (w*.2,w*.8):
                wins.append(f"M{r(x+dx-6)} {r(rt)}v-12l6-6 6 6v12z")
        floors=max(1,int((h-24)//34)); cols=max(2,int(w//28))
        d,l=windows(x,x+w,top,floors,cols); wins+=d; lits+=l
        x+=w
    return shapes,wins,lits

back_s,back_w,_=row(-40,W+40,170,240,"back",0)
front_s,front_w,front_l=row(-20,W+20,100,180,"front",2,with_spire=330)
random.shuffle(front_l)
lit=[l for l in front_l if 140<l[0]<280 and l[1]>H-120][:1]
litd="".join(f"M{r(x)} {r(y)}h10v16h-10z" for x,y in lit)

svg=(f'<svg class="roofs" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">'
 f'<g class="far">'+"".join(f'<path d="{p}"/>' for p in back_s)+f'<path class="w" d="{"".join(back_w)}"/></g>'
 f'<g class="near">'+"".join(f'<path d="{p}"/>' for p in front_s)+f'<path class="w" d="{"".join(front_w)}"/><path class="lit" d="{litd}"/></g>'
 f'<path class="ground" d="M0 {H-0.5}H{W}"/></svg>')
open('roofs.svg','w').write(svg)
print(len(svg))
