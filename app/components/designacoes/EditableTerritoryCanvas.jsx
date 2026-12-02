'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MapPin, Store, Trees, School, Plus, Minus, Pill, ShoppingCart, Utensils, Croissant, Church, Scissors, Hospital, RotateCcw, RotateCw } from 'lucide-react';
import { editableDrawingBounds, automaticReferenceGroups, TERRITORY_ROAD_WIDTH } from '@/app/lib/editable-territory';
import { roadLabelLayout } from '@/app/lib/road-label-layout';
import { territoryNumberPosition } from '@/app/lib/territory-number-position';

// The seaward normal to Avenida Beira Mar is about 103° clockwise from geographic north.
const BEACH_NORTH_BEARING = 103;
const ROTATION_STEP = 90;
const CARDINAL_DIRECTIONS = ['N', 'L', 'S', 'O'];
const BEACH_CAPTION_POSITIONS = [
  { x: 42, y: -8, textAnchor: 'middle' },
  { x: 85, y: 42, textAnchor: 'start' },
  { x: 42, y: 92, textAnchor: 'middle' },
  { x: -1, y: 42, textAnchor: 'end' },
];

function TerritoryCompass({ rotation }) {
  const captionPosition = BEACH_CAPTION_POSITIONS[rotation / ROTATION_STEP];
  return <figure className="shrink-0 text-slate-600">
    <svg width="246" height="124" viewBox="-81 -20 246 124" aria-hidden="true">
      <circle cx="42" cy="42" r="22" className="fill-slate-50 stroke-slate-300" />
      <g transform={`rotate(${rotation} 42 42)`}>
        <path d="M26 42H58 M42 59V42" className="fill-none stroke-slate-400" strokeWidth="1.5" />
        <path d="M42 21L47 43L42 40L37 43Z" className="fill-sky-700 dark:fill-sky-400" />
      </g>
      {CARDINAL_DIRECTIONS.map((direction, index) => {
        const angle = (rotation + index * ROTATION_STEP) * Math.PI / 180;
        return <text key={direction} x={42 + Math.sin(angle) * 32} y={42 - Math.cos(angle) * 32}
          textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="700"
          className={index === 0 ? 'fill-sky-800 dark:fill-sky-300' : 'fill-current'}>{direction}</text>;
      })}
      <text {...captionPosition} dominantBaseline="central" fontSize="12" className="fill-current">Norte (Praia)</text>
    </svg>
    <figcaption className="sr-only">Rosa dos ventos com norte, sul, leste e oeste. Norte (Praia).</figcaption>
  </figure>;
}

function drawingViewport(layout, rotation) {
  const bounds = editableDrawingBounds(layout);
  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;
  const radians = rotation * Math.PI / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  const width = bounds.width * cosine + bounds.height * sine;
  const height = bounds.height * cosine + bounds.width * sine;
  return { width, height, left: centerX - width / 2, top: centerY - height / 2, centerX, centerY };
}

function readableRoads(roads, rotation) {
  if (!rotation) return roads;
  const radians = rotation * Math.PI / 180;
  return roads.map(road => {
    const [startX, startY] = road.points[0];
    const [endX, endY] = road.points.at(-1);
    const screenDirection = (endX - startX) * Math.cos(radians) - (endY - startY) * Math.sin(radians);
    return screenDirection < -0.001 ? { ...road, points: [...road.points].reverse() } : road;
  });
}

export function EditableTerritoryCanvas({layout,color='#0284c7',number,editing=false,tool='',selected=null,onSelect,onChange,onCheckpoint,highlightSide=null,blocks=[],completedBlocks=[],onToggleBlock,rotation=0}) {
  const svg=useRef(null),drag=useRef(null);
  const prefix=useId().replace(/:/g,'');
  const [measureLabel,setMeasureLabel]=useState(()=>text=>text.length*9);
  useEffect(()=>{
    let active=true;
    document.fonts.ready.then(()=>{
      if(!active)return;
      const context=document.createElement('canvas').getContext('2d');
      if(context){context.font='600 18px Arial';setMeasureLabel(()=>text=>context.measureText(text).width);}
    });
    return()=>{active=false;};
  },[]);
  const angle = editing ? 0 : rotation;
  const roads = useMemo(() => readableRoads(layout.roads, angle), [layout.roads, angle]);
  const roadLabels=useMemo(()=>roads.map(road=>({road,parts:roadLabelLayout(road,roads,measureLabel)})),[roads,measureLabel]);
  const locate=event=>{const p=svg.current.createSVGPoint();p.x=event.clientX;p.y=event.clientY;const local=p.matrixTransform(svg.current.getScreenCTM().inverse());return [Math.max(0,Math.min(1000,local.x)),Math.max(0,Math.min(700,local.y))];};
  const numberPosition=useMemo(()=>territoryNumberPosition(layout,editing),[layout,editing]);
  const bounds=drawingViewport(layout,angle);
  const upright = ([x, y]) => angle ? `rotate(${-angle} ${x} ${y})` : undefined;
  const referenceGroups=useMemo(()=>automaticReferenceGroups(layout.landmarks),[layout.landmarks]);
  function start(event,type,index,id){if(!editing)return;event.stopPropagation();onCheckpoint?.();drag.current={type,index,id};event.currentTarget.setPointerCapture(event.pointerId);}
  function move(event){if(!drag.current||!editing)return;const p=locate(event),target=drag.current;let next;
    if(target.type==='outline')next={...layout,outline:layout.outline.map((old,i)=>i===target.index?p:old)};
    else if(target.type==='road')next={...layout,roads:layout.roads.map(r=>r.id===target.id?{...r,points:r.points.map((old,i)=>i===target.index?p:old)}:r)};
    else next={...layout,landmarks:layout.landmarks.map(m=>m.id===target.id?{...m,position:p}:m)};
    onChange?.(next);
  }
  function click(event){if(!editing)return;const p=locate(event);if(tool==='reference'){onCheckpoint?.();const id=crypto.randomUUID();onChange({...layout,landmarks:[...layout.landmarks,{id,name:'Nova referência',kind:'reference',position:p}]});onSelect?.({type:'landmark',id});}
    else if(tool==='road'){onCheckpoint?.();const id=crypto.randomUUID();onChange({...layout,roads:[...layout.roads,{id,name:'Nova rua',points:[p,[Math.min(980,p[0]+140),Math.min(680,p[1]+40)]]}]});onSelect?.({type:'road',id});}
    else onSelect?.({type:'outline'});
  }
  const pick=(event,item)=>{if(editing){event.stopPropagation();onSelect?.(item);}};
  const handle=(p,index,type,id)=><circle key={index} cx={p[0]} cy={p[1]} r="7" fill="white" stroke="#0f172a" strokeWidth="2" className="cursor-move" aria-label={`Ponto ${index+1} da ${type==='outline'?'forma':'rua'}`} onPointerDown={event=>start(event,type,index,id)} onClick={event=>event.stopPropagation()} onContextMenu={event=>{
    event.preventDefault();event.stopPropagation();
    const points=type==='outline'?layout.outline:layout.roads.find(r=>r.id===id)?.points;
    if(!points||points.length<=(type==='outline'?3:2))return;
    onCheckpoint?.();const next=points.filter((_,i)=>i!==index);
    onChange?.(type==='outline'?{...layout,outline:next}:{...layout,roads:layout.roads.map(r=>r.id===id?{...r,points:next}:r)});
  }}><title>Arraste para mover. Botão direito para remover.</title></circle>;
  return <svg ref={svg} viewBox={editing?'0 0 1000 700':`${bounds.left} ${bounds.top} ${bounds.width} ${bounds.height}`} role={onToggleBlock ? 'group' : 'img'} aria-label={`Mapa do Território ${number}`} className={`h-auto min-h-64 w-full rounded-xl border border-slate-200 bg-white ${editing?'touch-none':''}`} onPointerMove={move} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}} onClick={click}>
    <defs><pattern id={`${prefix}-grid`} width="25" height="25" patternUnits="userSpaceOnUse"><path d="M 25 0 L 0 0 0 25" fill="none" stroke="#e2e8f0" strokeWidth="0.7" /></pattern></defs>
    {editing&&<rect width="1000" height="700" fill={`url(#${prefix}-grid)`} />}
    <g transform={angle ? `rotate(${angle} ${bounds.centerX} ${bounds.centerY})` : undefined}>
    <polygon points={layout.outline.map(p=>p.join(',')).join(' ')} fill={color} fillOpacity="0.78" stroke={color} strokeWidth="4" strokeLinejoin="round" onClick={event=>{if(tool!=='road'&&tool!=='reference')pick(event,{type:'outline'});}} />
    {blocks.map(({ id, rings, position }, index) => {
      const done = completedBlocks.includes(id);
      const label = `Quadra ${index + 1} · ${done ? 'Concluída' : 'Pendente'}`;
      return <g key={id}>
        <path d={rings.map(ring => `M${ring.map(point => point.join(',')).join('L')}Z`).join(' ')}
          fillRule="evenodd" fill={done ? '#087b55' : 'transparent'}
          className={onToggleBlock ? 'cursor-pointer stroke-white/50 stroke-2 hover:stroke-white focus-visible:stroke-white focus-visible:stroke-4' : undefined}
          role={onToggleBlock ? 'button' : undefined} tabIndex={onToggleBlock ? 0 : undefined}
          aria-label={label} aria-pressed={onToggleBlock ? done : undefined}
          onClick={onToggleBlock ? () => onToggleBlock(id) : undefined}
          onKeyDown={onToggleBlock ? event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onToggleBlock(id);
          } : undefined}><title>{label}</title></path>
        <text x={position[0]} y={position[1]} transform={upright(position)} textAnchor="middle" dominantBaseline="central" fontSize="16"
          fontWeight="700" fill={done ? '#065f46' : '#0f172a'} stroke="white" strokeWidth="5"
          paintOrder="stroke" strokeLinejoin="round" pointerEvents="none">{`Q${index + 1}${done ? ' ✓' : ''}`}</text>
      </g>;
    })}
    {editing&&Number.isInteger(highlightSide)&&layout.outline[highlightSide]&&<g pointerEvents="none"><line x1={layout.outline[highlightSide][0]} y1={layout.outline[highlightSide][1]} x2={layout.outline[(highlightSide+1)%layout.outline.length][0]} y2={layout.outline[(highlightSide+1)%layout.outline.length][1]} stroke="#ea580c" strokeWidth="7" strokeDasharray="9 5" /><text x={(layout.outline[highlightSide][0]+layout.outline[(highlightSide+1)%layout.outline.length][0])/2} y={(layout.outline[highlightSide][1]+layout.outline[(highlightSide+1)%layout.outline.length][1])/2-12} textAnchor="middle" fontSize="18" fontWeight="700" fill="#9a3412" stroke="white" strokeWidth="4" paintOrder="stroke">Lateral {highlightSide+1}</text></g>}
    {/* Draw all street surfaces first so intersections cannot cover earlier labels. */}
    {roads.map(road=><path key={road.id} id={`${prefix}-${road.id}`} d={road.points.map((p,i)=>`${i?'L':'M'}${p[0]},${p[1]}`).join(' ')} stroke={selected?.id===road.id?'#cbd5e1':'white'} strokeWidth={TERRITORY_ROAD_WIDTH} strokeLinecap="round" strokeLinejoin="round" fill="none" onClick={event=>pick(event,{type:'road',id:road.id})} className={editing?'cursor-pointer':''} />)}
    {roadLabels.map(({road,parts})=><g key={road.id} aria-label={road.name} onClick={event=>pick(event,{type:'road',id:road.id})} className={editing?'cursor-pointer':''}>{parts.map((part,index)=><text key={index} fontFamily="Arial, sans-serif" fontSize={road.labelFontSize||18} fill="#0f172a" dominantBaseline="central" fontWeight="600" stroke="white" strokeWidth="3" strokeLinejoin="round" paintOrder="stroke"><textPath href={`#${prefix}-${road.id}`} startOffset={part.offset} textAnchor="middle" textLength={part.width} lengthAdjust="spacingAndGlyphs">{part.text}</textPath></text>)}</g>)}
    {editing&&selected?.type==='road'&&layout.roads.find(road=>road.id===selected.id)?.points.map((p,i)=>handle(p,i,'road',selected.id))}
    <g pointerEvents="none" transform={upright(numberPosition)}><circle cx={numberPosition[0]} cy={numberPosition[1]} r="26" fill="white" fillOpacity="0.9" stroke="#0f172a" strokeWidth="2" /><text x={numberPosition[0]} y={numberPosition[1]+9} textAnchor="middle" fontSize="25" fontWeight="700" fill="#0f172a">{number}</text></g>
    {layout.landmarks.filter(marker=>editing||!marker.id.startsWith('osm-point-')).map(marker=>{const Icon={school:School,shop:Store,square:Trees,reference:MapPin,pharmacy:Pill,supermarket:ShoppingCart,restaurant:Utensils,bakery:Croissant,church:Church,hairdresser:Scissors,hospital:Hospital}[marker.kind]||MapPin;const lines=marker.name.split(/\r?\n/),fontSize=marker.labelFontSize||16,lineHeight=fontSize*1.25;return <g key={marker.id} onClick={event=>pick(event,{type:'landmark',id:marker.id})} onPointerDown={event=>start(event,'landmark',0,marker.id)} className={editing?'cursor-move':''}><circle cx={marker.position[0]} cy={marker.position[1]} r="19" fill="white" stroke={selected?.id===marker.id?'#0f172a':color} strokeWidth="2" /><Icon x={marker.position[0]-11} y={marker.position[1]-11} width="22" height="22" color="#0f172a" /><text transform={`rotate(${marker.labelRotation||0} ${marker.position[0]} ${marker.position[1]})`} x={marker.position[0]+27} y={marker.position[1]+5-(lines.length-1)*lineHeight/2} fontSize={fontSize} fontWeight="600" fill="#0f172a" stroke="white" strokeWidth="4" paintOrder="stroke" strokeLinejoin="round">{lines.map((line,index)=><tspan key={index} x={marker.position[0]+27} y={marker.position[1]+5-(lines.length-1)*lineHeight/2+index*lineHeight}>{line}</tspan>)}</text></g>;})}
    {!editing&&referenceGroups.map(group=><g key={group.number} transform={upright(group.position)} aria-label={group.markers.map(marker=>marker.name).join(', ')}><title>{group.markers.map(marker=>marker.name).join(', ')}</title><circle cx={group.position[0]} cy={group.position[1]} r="15" fill="white" stroke={color} strokeWidth="2" /><text x={group.position[0]} y={group.position[1]} textAnchor="middle" dominantBaseline="central" fontSize="16" fontWeight="700" fill="#0f172a">{group.number}</text></g>)}
    {editing&&(tool==='outline'||selected?.type==='outline')&&layout.outline.map((p,i)=>handle(p,i,'outline'))}
    </g>
  </svg>;
}

export function EditableTerritoryView({ showReferences = true, ...props }) {
  const [zoom, setZoom] = useState(1);
  const [rotationDegrees, setRotation] = useState(0);
  const rotation = Math.round(rotationDegrees / ROTATION_STEP) * ROTATION_STEP % 360;
  const mapRotation = rotation - BEACH_NORTH_BEARING;
  const bounds = drawingViewport(props.layout, mapRotation);
  const references = showReferences ? automaticReferenceGroups(props.layout.landmarks) : [];
  const button = 'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-40';
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <TerritoryCompass rotation={rotation} />
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        <div role="group" aria-label="Giro do mapa" className="flex items-center gap-2">
          <button type="button" title="Girar 90° para a esquerda" aria-label="Girar mapa para a esquerda" className={button} onClick={() => setRotation((rotation + 360 - ROTATION_STEP) % 360)}><RotateCcw size={16} /></button>
          <button type="button" title="Voltar ao norte para cima" aria-label="Voltar ao norte para cima" disabled={rotation === 0} className="min-w-9 text-xs text-slate-600" onClick={() => setRotation(0)}>{rotation}°</button>
          <button type="button" title="Girar 90° para a direita" aria-label="Girar mapa para a direita" className={button} onClick={() => setRotation((rotation + ROTATION_STEP) % 360)}><RotateCw size={16} /></button>
        </div>
        <div role="group" aria-label="Zoom do mapa" className="flex items-center gap-2">
          <button type="button" aria-label="Diminuir desenho" disabled={zoom <= 1} className={button} onClick={() => setZoom(value => Math.max(1, value - 0.5))}><Minus size={16} /></button>
          <button type="button" className="text-xs text-slate-600" onClick={() => setZoom(1)} aria-label="Ajustar desenho à tela">{Math.round(zoom * 100)}%</button>
          <button type="button" aria-label="Ampliar desenho" disabled={zoom >= 3} className={button} onClick={() => setZoom(value => Math.min(3, value + 0.5))}><Plus size={16} /></button>
        </div>
      </div>
    </div>
    <div className="max-h-[80vh] overflow-auto">
      <div className="mx-auto" style={{ width: `calc(min(100%, ${64 * bounds.width / bounds.height}vh) * ${zoom})` }}>
        <EditableTerritoryCanvas {...props} rotation={mapRotation} />
      </div>
    </div>
    {references.length > 0 && <section className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <h4 className="mb-2 text-sm font-semibold text-slate-800">Pontos de referência</h4>
      <ol className="grid gap-2 sm:grid-cols-2">{references.map(group =>
        <li key={group.number} className="flex items-start gap-2 text-sm text-slate-700">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white font-bold">{group.number}</span>
          <span>{group.markers.map(marker => marker.name).join(' · ')}</span>
        </li>
      )}</ol>
    </section>}
    {props.layout.roads.some(road => road.googlePlaceId) && <p className="text-xs text-slate-500">Ruas consultadas no <a href="https://maps.google.com/" target="_blank" rel="noopener noreferrer" className="font-semibold underline">Google Maps</a>.</p>}
  </div>;
}
