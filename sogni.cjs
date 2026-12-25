'use strict';
module.exports={
 id:'sogni',name:'Sogni Create',docs:'https://docs.sogni.ai/models/',
 keyPlaceholder:'Sogni developer key',keyHelp:'https://dashboard.sogni.ai/api-keys',
 ...require('./sogni-transport.cjs'),
 ...require('./sogni-models.cjs')
};
