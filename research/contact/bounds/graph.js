// Deliberately includes scene + AO + filtered output. No disk or transfer in span.
globalThis.measureGraph=async(device,draw,read)=>{
  const info=device.adapterInfo
  const adapter=[info.vendor,info.architecture,info.device,info.description].join(' ').trim()
  const software=info.isFallbackAdapter!==false||/swiftshader|llvmpipe|warp|software/i.test(adapter)
  const warm=software?1:20, repeat=software?(globalThis.small?3:1):100
  const q=device.features.has('timestamp-query')
  if(!q) throw Error('Missing timestamps')
  const querySet=device.createQuerySet({type:'timestamp',count:64})
  const resolve=device.createBuffer({size:512,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})
  const host=device.createBuffer({size:512,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})
  device.pushErrorScope('validation')
  console.log('starting '+adapter);for(let i=0;i<warm;i++) draw(); console.log('draw called')
  await device.queue.onSubmittedWorkDone()
  console.log('warm');const proto=GPUCommandEncoder.prototype
  const ms=[],wall=[],passes=[]
  for(let i=0;i<repeat;i++){
    let count=0
    const originals={}
    const start=performance.now()
    for(const key of ['beginRenderPass','beginComputePass']){
      const orig=originals[key]=proto[key]
      proto[key]=function(desc={}){
        if(desc.timestampWrites||count>=32) throw Error('Invalid pass graph')
        const index=count++*2
        return orig.call(this,{...desc,timestampWrites:{querySet,beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}})
      }
    }
    try {draw()} finally {Object.assign(proto,originals)}
    if(count<2) throw Error('no passes')
    const cmd=device.createCommandEncoder()
    cmd.resolveQuerySet(querySet,0,count*2,resolve,0)
    cmd.copyBufferToBuffer(resolve,0,host,0,count*16)
    device.queue.submit([cmd.finish()])
    await host.mapAsync(GPUMapMode.READ)
    wall.push(performance.now()-start)
    const a=Array.from(new BigUint64Array(host.getMappedRange(),0,count*2))
    host.unmap()
    const pairs=Array.from({length:count},(_,j)=>a.slice(j*2,j*2+2)).sort((x,y)=>Number(x[0]-y[0]))
    a.splice(0,a.length,...pairs.flat())
    if(a.at(-1)<=a[0]||a.some((x,j)=>j>0&&a[j-1]>x)) throw Error('invalid timestamp ordering '+a)
    ms.push(Number(a.at(-1)-a[0])/1e6)
    passes.push(count);console.log('pass '+count+' '+ms.at(-1))
  }
  const err=await device.popErrorScope()
  if(err) throw Error(err.message)
  if(new Set(passes).size!==1) throw Error('unstable pass count')
  const data=await read()
  const u=new Uint16Array(data.buffer,data.byteOffset,data.byteLength/2)
  const vals=new Uint16Array(globalThis.indices.map(i=>u[4*i]))
  let s=''
  for(let i=0;i<vals.length;i+=4096)s+=String.fromCharCode(...new Uint8Array(vals.buffer,i*2,Math.min(vals.length-i,4096)*2))
  return {adapter,software,ms,wall,passes:passes[0],raw:btoa(s)}
}
