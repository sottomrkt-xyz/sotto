(function(){var nav=document.getElementById('nav');addEventListener('scroll',function(){nav.classList.toggle('scrolled',scrollY>8)},{passive:true});
var b=document.getElementById('burger'),m=document.getElementById('mnav');if(b&&m)b.addEventListener('click',function(){m.style.top=Math.max(0,nav.getBoundingClientRect().bottom)+'px';b.setAttribute('aria-expanded',String(m.classList.toggle('open')))});
var links=[].slice.call(document.querySelectorAll('.toc a[href^="#"]'));if(!('IntersectionObserver' in window))return;
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){links.forEach(function(a){a.classList.toggle('on',a.getAttribute('href')==='#'+e.target.id)})}})},{rootMargin:'-30% 0px -60% 0px'});
document.querySelectorAll('.tsec,.block').forEach(function(x){io.observe(x)});})();
(function(){var p=document.getElementById('prog');if(!p)return;function u(){var h=document.documentElement,m=h.scrollHeight-innerHeight;p.style.transform='scaleX('+(m>0?Math.min(1,scrollY/m):0)+')'}addEventListener('scroll',u,{passive:true});addEventListener('resize',u);u()})();
