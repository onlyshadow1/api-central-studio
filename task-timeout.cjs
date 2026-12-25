'use strict';
// A task status is authoritative. A network timeout thrown while reading
// status says nothing about whether the task itself has finished.
function isTimeoutStatus(status){
  return typeof status==='string'&&/^timed?[\s_-]*out$/i.test(status.trim());
}
function taskResult(job,expected){
  if(expected!==undefined&&job?.id!==expected)throw Error('Provider returned a different task ID.');
  if(!isTimeoutStatus(job?.state??job?.status))return job;
  const reason=typeof job.error==='string'?job.error.trim():'';
  return {...job,state:'failed',url:'',urls:[],error:/timed?[\s_-]*out/i.test(reason)?reason:
    ('The task timed out. '+reason).trim()};
}
module.exports={isTimeoutStatus,taskResult};
