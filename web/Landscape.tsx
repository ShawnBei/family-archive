function Grove({ left, base, scale }: { left: number; base: number; scale: number }) {
  return <g transform={`translate(${left} ${base}) scale(${scale})`}>
    <path d="M-13 0Q-2-36-10-101L-73-163L-8-117L-13-187L1-130L38-178L6-110L6-80L75-125L8-63Q2-25 16 0" fill="#264c74"/>
    {[
      [-77,-157,48,'#6c9faa'],[-28,-202,54,'#79b8b1'],[35,-196,47,'#88c3b8'],
      [81,-147,40,'#51969e'],[-5,-158,50,'#438794'],[-96,-117,32,'#408594'],
      [52,-122,38,'#33748a'],[-39,-119,38,'#367d8b'],[10,-208,29,'#afd2b5']
    ].map(([horizontal,vertical,radius,fill],index) =>
      <circle key={index} cx={horizontal} cy={vertical} r={radius} fill={String(fill)} opacity=".89"/>)}
    <path d="M0 -51Q8-115 -7-187M0-85Q-40-113-79-162M0-115Q39-140 52-184M-3-148L-35-188M0-63Q56-98 79-141M-42-123L-45-150M28-137L28-167M48-100L77-109"
      stroke="#244961" strokeWidth="4" strokeLinecap="round" fill="none"/>
    {Array.from({length:65},(_,index)=>{
      const angle = index * 2.4
      const radius = 96 * Math.sqrt(index/65)
      return <ellipse key={index} rx="2.6" ry="5" transform={`translate(${radius*Math.sin(angle)*1.2} ${-164+radius*Math.cos(angle)*.8}) rotate(${angle*49})`}
        fill={index%2 ? '#f8f6c4' : '#00575e'} opacity=".38"/>
    })}
  </g>
}

export function Landscape() {
  return <svg className="landscape" viewBox="0 0 420 510" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stopColor="#dcecff"/><stop offset=".72" stopColor="#fff8e7"/>
      </linearGradient>
      <linearGradient id="hill" x2="0" y2="1">
        <stop stopColor="#448694"/><stop offset="1" stopColor="#234f71"/>
      </linearGradient>
    </defs>
    <rect width="420" height="510" fill="url(#sky)"/>
    <circle cx="310" cy="189" r="45" fill="#fed395"/>
    <path fill="#fff" opacity=".68" d="M235 206q30-4 53-1q22-24 51-8q32-20 56 5l25 4ZM0 178q28-20 62-4q40-10 86 5H0"/>
    <path stroke="#466687" strokeWidth="1.7" fill="none" strokeLinecap="round" d="M243 142q7-1 12 4q3-7 10-8M282 119q5-2 9 3q2-5 7-6M275 160q6 0 10 4q2-6 8-6"/>
    <path fill="#ccdfdf" d="M0 301Q60 232 115 256T220 298Q285 292 336 251T420 241V510H0"/>
    <path fill="#9cc5ce" d="M0 282Q65 287 155 332T324 310T420 279V510H0"/>
    <path fill="#f9f5e0" d="M0 343H420V510H0"/>
    <path fill="#c7e4e4" d="M0 346H280Q176 352 295 358T420 399V510H0"/>
    <path fill="#76adb2" d="M420 319Q240 335 330 357T420 385"/>
    <Grove left={370} base={354} scale={.19}/><Grove left={397} base={355} scale={.13}/>
    <path fill="#619e9d" d="M0 326Q95 342 170 371T420 393V510H0"/>
    <Grove left={150} base={399} scale={.91}/>
    <path fill="url(#hill)" d="M0 376Q101 362 200 403T420 414V510H0"/>
    <path fill="#2b5977" d="M420 399Q340 388 198 451T0 451V510H420"/>
    <path fill="#224966" d="M0 409Q117 405 201 452T420 471V510H0"/>
    {Array.from({length:44},(_,index)=><path key={index} stroke="#f3d599" strokeWidth="2" strokeLinecap="round" opacity=".8"
      d={`M${(index*71)%420} ${425+Math.sin(index*6)*18+index*1.45}l3 -3`}/>)}
  </svg>
}
