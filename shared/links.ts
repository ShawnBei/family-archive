export type Clue={name:string;year:string;ancestry:string;evidence:string}
export type LinkRecord={
  id:string;version:number;state:'invited'|'comparing'|'one_confirmed'|'linked'
  partner:string;outgoing:boolean;person:string|null;local:Clue|null;other:Clue|null
  confirmed:boolean;expires:string
  grant:null|{mine:boolean;approved:boolean;until:string;purpose:string;description?:string}
}
export type LinkData={
  cases:LinkRecord[]
  options:{id:string;name:string;year:string;ancestry:string}[]
  edges:{id:string;source:string;target:string;parent:string;child:string}[]
}
