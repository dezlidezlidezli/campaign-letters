```html
<div class="ag-wrap" role="img" aria-label="A grid of 41 garden plots, 14 of them highlighted as held by tenants of the Association. The licence ends on 31 May 2027.">
<div class="ag-grid"><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot ag-t"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span><span class="ag-plot"></span></div>
<p class="ag-key"><span class="ag-t ag-sw"></span> 14 of 41 plots are held by Association tenants</p>
<p class="ag-date">Licence ends 31 May 2027</p>
</div>
```
```css
.ag-wrap{max-width:720px;margin:0 auto;text-align:center;color:var(--band-ink)}
.ag-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(28px,1fr));gap:6px;max-width:420px;margin:0 auto 12px}
.ag-plot{aspect-ratio:1;border:2px solid var(--band-ink);border-radius:calc(var(--radius) / 2);background:color-mix(in srgb, var(--band-ink) 12%, transparent);display:block}
.ag-plot.ag-t,.ag-sw.ag-t{background:var(--band-ink)}
.ag-key{margin:0 0 6px;font-size:1rem;display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap}
.ag-sw{display:inline-block;width:16px;height:16px;border:2px solid var(--band-ink);border-radius:3px}
.ag-date{margin:0;font-family:var(--display);font-size:2rem}
```
