'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv=(ch,...a)=>ipcRenderer.invoke(ch,...a);
const on=(ch,cb)=>ipcRenderer.on(ch,(_,d)=>cb(d));
contextBridge.exposeInMainWorld('api',{
  // Lite: where the page's video area is, so the video window can sit over it
  // (null when no video is showing). Sent, not invoked: it follows resizes.
  video:{
    setRect: r=>ipcRenderer.send('video:rect', r ? { x:+r.x, y:+r.y, width:+r.width, height:+r.height } : null),
  },
  // v3.59.0: subtitles from the audio, by whisper.cpp on this computer (main/transcribe.js)
  transcribe:{
    start: o=>inv('transcribe:start',{ file:String(o?.file||''), aid:o?.aid?String(o.aid):'', at:+o?.at||0, duration:+o?.duration||0, lang:String(o?.lang||'auto'), translate:!!o?.translate, model:String(o?.model||'base'), live:!!o?.live }),
    stop: ()=>inv('transcribe:stop'),
    at: t=>inv('transcribe:at',+t||0),
    status: ()=>inv('transcribe:status'),
    onProgress: cb=>on('transcribe:progress',cb),
    onUpdate: cb=>on('transcribe:update',cb),
    onLive: cb=>on('transcribe:live',cb),
    onError: cb=>on('transcribe:error',cb),
  },
  win:{
    minimize:  ()=>inv('win:minimize'),
    maximize:  ()=>inv('win:maximize'),
    close:     ()=>inv('win:close'),
    fullscreen:()=>inv('win:fullscreen'),
    alwaysTop: v=>inv('win:alwaysTop',v),
    onHidden:  cb=>on('win:hidden',cb),   // minimised or hidden (v3.30.0)
    isFs:      ()=>inv('win:isFs'),
    snap:      zone=>inv('win:snap',zone),
    theatre:   ()=>inv('win:theatre'),
    pipSize:()=>inv('win:pipSize'),
    pip:       on=>inv('win:pip',on),
    onState:   cb=>on('win:state',cb),
    onPipState:cb=>on('win:pipState',cb),
  },
  // v3.52.0: playlists for the TV tab, fetched by the app and kept for the next start
  tv:{ load: source=>inv('tv:load',source), restore: ()=>inv('tv:restore'), forget: ()=>inv('tv:forget'),
    // v3.65.0: more than one playlist, logos kept on disk, and the TV guide
    playlists: ()=>inv('tv:playlists'), select: id=>inv('tv:select',id), remove: id=>inv('tv:remove',id), rename: (id,name)=>inv('tv:rename',id,name),
    setGuide: (id,address)=>inv('tv:setGuide',id,address), logos: urls=>inv('tv:logos',urls),
    guideLoad: o=>inv('tv:guideLoad',o), guideNow: (gids,t)=>inv('tv:guideNow',gids,t), guideRange: (gids,from,to)=>inv('tv:guideRange',gids,from,to),
    guideDetail: (gid,s)=>inv('tv:guideDetail',gid,s), guideInfo: ()=>inv('tv:guideInfo'), guideDrop: id=>inv('tv:guideDrop',id), onGuide: cb=>on('tv:guide',cb) },
  // v3.53.0: the Games tab
  games:{ list: ()=>inv('games:list'), get: id=>inv('games:get',id), remove: id=>inv('games:remove',id), core: ()=>inv('games:core'), removeCore: ()=>inv('games:removeCore'),
          addRoms: ()=>inv('games:addRoms'), removeRom: id=>inv('games:removeRom',id), pickFolder: ()=>inv('games:pickFolder'), clearFolder: ()=>inv('games:clearFolder') },
  dialog:{
    open:    ()=>inv('dialog:open'),
    openSub: ()=>inv('dialog:openSub'),
    openPDF: ()=>inv('dialog:openPDF'),
    savePDF: defaultName=>inv('dialog:savePDF',defaultName),
    openM3u:  ()=>inv('dialog:openM3u'),
    saveM3u:  defaultName=>inv('dialog:saveM3u',defaultName),
  },
  pdfFile:{
    write:(path,data)=>inv('pdf:writeFile',path,data),
  },
  plugins:{
    list:       ()=>inv('plugins:list'),
    setEnabled: (id,en)=>inv('plugins:setEnabled',id,en),
    openFolder: ()=>inv('plugins:openFolder'),
    css:        (id)=>inv('plugins:css',id),
  },
  mpv:{
    cmd:         (c,...a)=>inv('mpv:cmd',c,...a),
    open:        files=>inv('mpv:open',files),
    append:      f=>inv('mpv:append',f),
    status:      ()=>inv('mpv:status'),
    getPlaylist: ()=>inv('mpv:getPlaylist'),
    caps:        ()=>inv('mpv:caps'),          // v3.66.0: { soxr }
    aoWatch:     ms=>inv('mpv:aoWatch',ms),    // v3.66.0
    aoLog:       ()=>inv('mpv:aoLog'),         // v3.66.0
    thumbAt:     (f,t)=>inv('media:thumbAt',f,t),   // a picture for the seek bar (v3.46.0)
    onStatus:    cb=>on('mpv:status',cb),
    onEvent:     cb=>on('mpv:event',cb),
    onProp:      cb=>on('mpv:prop',cb),
    onOpened:    cb=>on('mpv:opened',cb),
    onMediaProps:cb=>on('mpv:mediaProps',cb),
  },
  adj:{
    subDelay:   d=>inv('adj:subDelay',d),
    audioDelay: d=>inv('adj:audioDelay',d),
    resetSub:   ()=>inv('reset:subDelay'),
    resetAudio: ()=>inv('reset:audioDelay'),
  },
  app:{
    version:      ()=>inv('app:version'),
    external:     u=>inv('app:external',u),
    addRecent:    f=>inv('app:addRecent',f),
    checkUpdate:  ()=>inv('app:checkUpdate'),
    installUpdate:()=>inv('app:installUpdate'),
    isDefault:    ()=>inv('app:isDefault'),
    setDefault:   ()=>inv('app:setDefault'),
    onUpdater:    cb=>on('updater:status',cb),
    onFirstRun:   cb=>on('app:firstRun',cb),
    // v1.9.0: Lite mode info from main process — build-time flag, platform,
    // arch, real CPU/RAM counts (used by the renderer's auto-detect).
    perfInfo:     ()=>inv('app:perfInfo'),
    diagnostics:  ()=>inv('app:diagnostics'),
  },
  gallery:{
    browse:()=>inv('gallery:browse'),
    scan:  f=>inv('gallery:scan',f),
    thumb: (f,size)=>inv('gallery:thumb',f,size),
  },
  music:{
    art: f=>inv('media:art',f),   // the album art for one file (v3.32.0)
    tags: paths=>inv('music:tags',paths),
    lyrics: (file,meta,opts)=>inv('lyrics:get',file,meta,opts),   // v3.38.0
    // v3.39.0: searched by the person, chosen, loaded from a file, taken back,
    // YouTube's captions, and whether yt-dlp is here yet.
    lyricsSearch: (query,meta)=>inv('lyrics:search',query,meta),
    lyricsPick: (file,meta,id)=>inv('lyrics:pick',file,meta,id),
    lyricsLoad: (file,meta,path)=>inv('lyrics:load',file,meta,path||null),
    lyricsUnpin: (file,meta)=>inv('lyrics:unpin',file,meta),
    lyricsYoutube: (file,meta)=>inv('lyrics:youtube',file,meta),
    lyricsSaved: ()=>inv('lyrics:saved'),                            // v3.50.0: saved lyrics
    lyricsClearSaved: ()=>inv('lyrics:clearSaved'),
    lyricsSaveLrc: (file,text,opts)=>inv('lyrics:saveLrc',file,text,opts?{replace:!!opts.replace}:undefined),
    // v3.59.0: headphone correction, from OPRA's database (main/opra.js)
    opraSearch: q=>inv('opra:search',String(q||'')),
    opraEq: id=>inv('opra:eq',String(id||'')),
    ytdlp: ()=>inv('lyrics:ytdlp'),
    // v3.66.0: loudness measured ahead (main/loudness-scan.js)
    loudnessScan: paths=>inv('music:loudnessScan',Array.isArray(paths)?paths.filter(p=>typeof p==='string').slice(0,100000):[]),
    loudnessAll: ()=>inv('music:loudnessAll'),
    onLoudness: cb=>on('music:loudness',cb),
  },
  // v3.67.0: the Tools tab. The media tools run in mpv (main/tools-service.js); files the page makes are saved through a dialog.
  // v3.68.0: room correction's impulse responses, and the head for headphone surround (main/sound-files.js)
  sound:{
    room: f=>inv('sound:room', typeof f==='string'?f:''),
    hrir: ()=>inv('sound:hrir'),
  },
  // v3.71.0: the Films tab's library, a picture of each film and of its chapters, and the files beside one (main/films-service.js)
  films:{
    scan: folders=>inv('films:scan',(Array.isArray(folders)?folders:[]).filter(f=>typeof f==='string').slice(0,50)),
    poster: (f,at)=>inv('films:poster',String(f||''),+at||0),
    chapterPics: (f,times)=>inv('films:chapterPics',String(f||''),(Array.isArray(times)?times:[]).map(Number).slice(0,120)),
    around: f=>inv('films:around',String(f||'')),
    folder: d=>inv('films:folder',String(d||'')),   // every video and song in a folder, for the playlist
  },
  tools:{
    caps: ()=>inv('tools:caps'),
    probe: f=>inv('tools:probe',String(f||'')),
    run: job=>inv('tools:run',job&&typeof job==='object'?JSON.parse(JSON.stringify(job)):null),
    cancel: id=>inv('tools:cancel',+id),
    pickOut: (name,kind)=>inv('tools:pickOut',String(name||''),String(kind||'')),
    pickDir: ()=>inv('tools:pickDir'),
    save: (name,data,filters)=>inv('tools:save',{ name:String(name||'file'), data:data instanceof Uint8Array?data:new Uint8Array(data||[]), filters:Array.isArray(filters)?filters:undefined }),
    saveAll: files=>inv('tools:saveAll',{ files:(Array.isArray(files)?files:[]).map(f=>({ name:String(f?.name||'file'), data:f?.data instanceof Uint8Array?f.data:new Uint8Array(f?.data||[]) })) }),
    reveal: p=>inv('tools:reveal',String(p||'')),
    made: p=>inv('tools:made',String(p||'')),
    screenSources: ()=>inv('tools:screenSources'),
    screenPick: id=>inv('tools:screenPick',String(id||'')),
    onProgress: cb=>on('tools:progress',cb),
    onDone: cb=>on('tools:done',cb),
  },
  // A dropped file's place on disk (v3.39.0). File.path is gone from Electron
  // (since 32), and dropping files on the player did nothing without this.
  files:{
    pathOf: f=>{ try { return webUtils.getPathForFile(f) || ''; } catch (_) { return ''; } },
  },
  // On battery power or not, and when that changes (v3.39.0, power.js).
  power:{
    battery: ()=>inv('power:battery'),
    onBattery: cb=>on('power:battery',cb),
  },
});
