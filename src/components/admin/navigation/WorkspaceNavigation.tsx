import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {ChevronDown,ChevronsUpDown,Menu,PanelLeftClose,PanelLeftOpen,Search,X} from 'lucide-react'
import {search,type Leaf,type Route,type Tree,type Workspace,workspaceNames} from './workspaces'
import './workspace.css'

type Panel='drawer'|'search'|'switch'|{title:string;top:number}
type Layout={rail:boolean; groups:Record<string,boolean>}
type Props={
    tree:Tree
    kind:Workspace
    context:string
    name:string
    logo?:string|null
    choices:{id:string;name:string;kind:Workspace}[]
    user:string
    current:string
    select:(route:Route)=>void
    switchTo:(id:string)=>void
    badges:Partial<Record<Route,{count:number;label:string}>>
    footer:ReactNode
}

function initial(key:string,tree:Tree,current:string):Layout{
    let stored:Partial<Layout>={}
    try{stored=JSON.parse(localStorage.getItem(key)??'{}')??{}}catch{/* session only */}
    const groups:Record<string,boolean>={}
    for(const g of tree.sections){
        const saved=stored.groups?.[g.title]
        groups[g.title]=g.items.some(i=>i.id===current)||(typeof saved==='boolean'?saved:!!g.expanded)
    }
    return {rail:stored.rail===true,groups}
}

export function WorkspaceNavigation({tree,kind,context,name,logo,choices,user,current,select,switchTo,badges,footer}:Props){
    const key='thq.admin.nav.v2.'+[user,kind,context].join('.')
    const [layout,setLayout]=useState(()=>initial(key,tree,current))
    const [panel,show]=useState<Panel|null>(null)
    const [query,update]=useState('')
    const [index,highlight]=useState(0)
    const dialog=useRef<HTMLDialogElement>(null)
    const input=useRef<HTMLInputElement>(null)
    const trigger=useRef<HTMLElement|null>(null)
    const previous=useRef(current)
    const results=search(tree,query)
    const group=typeof panel==='object'&&panel?tree.sections.find(g=>g.title===panel.title):null
    const heading=group?.title??(panel==='switch'?'Switch workspace':panel==='search'?'Find a feature':'Administration menu')
    const rail=layout.rail
    const active=tree.sections.find(g=>g.items.some(item=>item.id===current))?.title
    useEffect(()=>{
        try{localStorage.setItem(key,JSON.stringify(layout))}catch{/* unavailable storage */}
    },[layout,key])
    useLayoutEffect(()=>{
        if(previous.current!==current){
            previous.current=current
            show(null)
            if(active)setLayout(old=>({...old,groups:{...old.groups,[active]:true}}))
        }
    },[current,active])
    function open(next:Panel){
        if(!panel)trigger.current=document.activeElement as HTMLElement
        update('');highlight(0);show(next)
    }
    function dismiss(restore=true){
        dialog.current?.close()
        show(null);update('')
        if(restore)trigger.current?.focus()
    }
    useLayoutEffect(()=>{
        if(!panel)return
        const el=dialog.current!
        const overflow=document.body.style.overflow
        document.body.style.overflow='hidden'
        el.showModal()
        if(panel==='search')input.current?.focus()
        else el.querySelector<HTMLElement>('[aria-current="page"],button')?.focus()
        return ()=>{el.close();document.body.style.overflow=overflow}
    },[panel])
    useEffect(()=>{
        function shortcut(e:KeyboardEvent){
            if(e.defaultPrevented||e.isComposing||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k')return
            if(e.target instanceof HTMLElement&&(e.target.isContentEditable||e.target.closest('input,textarea,select,[role=textbox]')))return
            if(document.querySelector('dialog[open], [aria-modal=true]')&&!panel)return
            e.preventDefault()
            open('search')
        }
        function resize(){if(panel)dismiss()}
        const viewport=matchMedia('(min-width:1024px)')
        viewport.addEventListener('change',resize)
        document.addEventListener('keydown',shortcut)
        return ()=>{document.removeEventListener('keydown',shortcut);viewport.removeEventListener('change',resize)}
    },[panel])
    useEffect(()=>{if(panel==='search')document.getElementById('thq-result-'+index)?.scrollIntoView({block:'nearest'})},[panel,index,query])

    function visit(id:Route){
        if(panel)dismiss(false)
        select(id)
        requestAnimationFrame(()=>{
            const main=document.getElementById('workspace-content')
            main?.focus({preventScroll:true})
            window.scrollTo(0,0)
        })
    }
    function leaf(item:Leaf,small=false){
        const Icon=item.icon
        const badge=badges[item.id]
        return <button type="button" key={item.id} data-module={item.id} title={small?item.label:undefined}
            className="wn-row" aria-current={current===item.id?'page':undefined}
            aria-label={small?item.label:undefined} onClick={()=>visit(item.id)}>
            <Icon size={18} aria-hidden/>{!small&&<><span>{item.label}</span>
                {badge&&badge.count>0&&<b aria-label={badge.count+' '+badge.label}>{badge.count}</b>}</>}
        </button>
    }
    const identity=<><span className="wn-avatar" aria-hidden>{logo?<img src={logo} alt=""/>:name.split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase()}</span>
        <span className="wn-name"><strong title={name}>{name}</strong><small>{workspaceNames[kind]}</small></span></>
    function menu(small:boolean,mobile=false){
        return <>
            <div className="wn-top">
                <div className="wn-brand">
                    {!small&&<a href="/" aria-label="TournamentHQ"><img src="/assets/tournamenthq-logo.png" alt="TournamentHQ"/></a>}
                    {mobile?<button type="button" aria-label="Close menu" onClick={()=>dismiss()}><X/></button>:
                        <button type="button" aria-label={small?'Expand navigation':'Collapse navigation'} title={small?'Expand navigation':'Collapse navigation'}
                            onClick={()=>setLayout({...layout,rail:!rail})}>{small?<PanelLeftOpen/>:<PanelLeftClose/>}</button>}
                </div>
                {choices.length>1?<button type="button" className="wn-context" title={name} aria-label={'Switch workspace, '+name}
                    onClick={()=>open('switch')}>{small?<ChevronsUpDown/>:<>{identity}<ChevronsUpDown size={16}/></>}</button>:
                    !small&&<div className="wn-context">{identity}</div>}
                <button type="button" className="wn-search" aria-label="Find a feature" title="Find a feature" onClick={()=>open('search')}>
                    <Search size={18}/>{!small&&<>Find a feature…{!mobile&&<kbd>Ctrl K</kbd>}</>}
                </button>
            </div>
            <nav aria-label="Administration modules">
                {tree.home&&leaf(tree.home,small)}
                {tree.sections.map(({items,title},i)=>{
                    const Icon=items[0].icon
                    const id='wn-'+(mobile?'drawer':'desk')+i
                    return small?<button key={title} type="button" className="wn-row" aria-label={title} title={title}
                        data-active={active===title} aria-haspopup="dialog" aria-expanded={group?.title===title}
                        onClick={e=>open({title,top:e.currentTarget.getBoundingClientRect().top})}><Icon size={20}/></button>:
                        <section key={title}>
                            <button type="button" className="wn-section" aria-controls={id} aria-expanded={layout.groups[title]}
                                data-active={active===title} onClick={()=>setLayout({...layout,groups:{...layout.groups,[title]:!layout.groups[title]}})}>
                                {title}<ChevronDown size={15}/>
                            </button>
                            <div id={id} hidden={!layout.groups[title]}>{items.map(item=>leaf(item))}</div>
                        </section>
                })}
                {!small&&<div className="wn-footer">{footer}</div>}
            </nav>
        </>
    }
    return <div className="wn" data-rail={rail}>
        <aside className="wn-desktop">{menu(rail)}</aside>
        <button type="button" className="wn-mobile" aria-label="Open menu" aria-expanded={panel==='drawer'} aria-controls="wn-dialog"
            onClick={()=>open('drawer')}><Menu size={23}/></button>
        <dialog onKeyDown={event=>{
            if(event.key!=='Tab')return
            const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button,input,select,a[href]'))
                .filter(node=>node.tabIndex>=0&&!node.matches(':disabled')&&node.getClientRects().length)
            const first=controls[0],last=controls[controls.length-1]
            if(first&&event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
            else if(last&&!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
        }} ref={dialog} id="wn-dialog" aria-label={heading} className={'wn-modal '+(group?'wn-fly':panel==='drawer'?'wn-drawer':'')}
            style={panel&&typeof panel==='object'?{top:Math.max(8,Math.min(panel.top,window.innerHeight-420))}:undefined}
            onCancel={e=>{e.preventDefault();dismiss()}} onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
            {panel==='drawer'?<div className="wn-drawer-body">{menu(false,true)}</div>:panel&&<div className="wn-box">
                <div className="wn-title"><strong>{heading}</strong>
                    <button type="button" aria-label="Close panel" onClick={()=>dismiss()}><X size={20}/></button>
                </div>
                {group?.items.map(item=>leaf(item))}
                {panel==='switch'&&choices.map(c=><button type="button" className="wn-row" key={c.id} aria-current={context===c.id?'page':undefined}
                    onClick={()=>{dismiss();if(context!==c.id)switchTo(c.id)}}>
                    <span>{c.name}<small>{workspaceNames[c.kind]}</small></span></button>)}
                {panel==='search'&&<>
                    <div className="wn-query"><Search size={18}/>
                        <input ref={input} role="combobox" aria-label="Search features" aria-expanded="true"
                            aria-autocomplete="list" aria-controls="wn-list" aria-activedescendant={results.length?'thq-result-'+index:undefined}
                            placeholder="Find a feature…" value={query} onChange={e=>{update(e.target.value);highlight(0)}}
                            onKeyDown={e=>{
                                if(e.nativeEvent.isComposing||!results.length)return
                                if(e.key==='Enter'){e.preventDefault();visit(results[index].item.id)}
                                if(e.key==='ArrowDown'||e.key==='ArrowUp'){
                                    e.preventDefault();highlight((index+(e.key==='ArrowDown'?1:-1)+results.length)%results.length)
                                }
                            }}/>
                        {query&&<button type="button" aria-label="Clear search" onClick={()=>{update('');highlight(0);input.current?.focus()}}><X size={16}/></button>}
                    </div>
                    <div className="wn-list" id="wn-list" role="listbox" aria-label="Features">
                        {results.map(({item,group},i)=><button key={item.id} type="button" role="option" tabIndex={-1}
                            className="wn-row" id={'thq-result-'+i} aria-selected={i===index}
                            onClick={()=>visit(item.id)}><item.icon size={18}/><span>{item.label}<small>{group}</small></span></button>)}
                    </div>
                    {!results.length&&<p role="status">No matching features in this workspace.</p>}
                    <small>↑ ↓ Navigate · Enter Open · Esc Close</small>
                </>}
            </div>}
        </dialog>
    </div>
}
