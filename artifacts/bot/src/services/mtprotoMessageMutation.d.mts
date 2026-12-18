export type Mutation=(method:string,payload:Record<string,unknown>)=>Promise<unknown>;
export function openMtprotoMessageMutation(options:{token:string;apiId:number;apiHash:string;storage:string;expectedUsername?:string;loadSdk?:()=>Promise<unknown>}):Promise<{mutate:Mutation;close:()=>Promise<void>}>;
