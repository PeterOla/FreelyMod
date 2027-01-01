// Local evidence for two different decisions: does the task need the
// candidate's experience, and does it need technical reasoning? Evaluate
// both before choosing a route. Only positive, unopposed signals earn Mini.
export type Intent = "introduction" | "personal" | "technical" | "coding" | "greeting" | "mixed" | "uncertain";

// Reuse the decision during context selection, routing and prompt assembly.
// No routing field crosses the wire, and no transcript survives its request.
type Input = { question: string };
const decisions = new WeakMap<Input, { text: string; intent: Intent }>();
export function intentFor(input: Input): Intent {
  const cached = decisions.get(input);
  if (cached?.text === input.question) return cached.intent;
  const intent = intentOf(input.question);
  decisions.set(input, { text: input.question, intent });
  return intent;
}

function matches(text: string, cues: readonly RegExp[]) {
  return cues.some(cue => cue.test(text));
}

const introduction = [
  /\b(?:introduce yourself|self[- ]introduction|(?:tell|say|share|describe).{0,46}(?:about yourself|who you are)|(?:walk|take) (?:me|us) through your (?:background|career|experience|resume|cv))\b/,
  /\b(?:what(?:'s| is| are)|summarize|describe|about|outline|overview of) your (?:professional |core |main |key |strongest )?(?:experience|background|strengths|expertise)\b/,
  /\b(?:give|share|start with) .{0,24}(?:introduction|overview of yourself)\b/,
];

// Conversational cues refer to the meeting or to the person. Words such as
// "screen", "connection" or "time" in isolation are insufficient evidence.
const conversation = [
  /\b(?:having|had|have|enjoying) (?:a |an )?(?:nice |good |great |lovely )?(?:day|week|morning|afternoon|evening|weekend|break)\b/,
  /\b(?:how have you been|how are things|how's it going|how's life)(?: (?:since|this|these|recently|lately)\b|$)/,
  /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you|please go ahead|let's (?:begin|continue|start)|are you ready)(?:[,.! ]+[\w'-]+){0,2}[.!?]*$/,
  /\b(?:nice to meet you|good to (?:meet|see) you|how (?:are|have) you(?: been| doing| feeling)?(?: today| so far| this \w+)?[?!. ]*$|how(?:'s| is| are) (?:it going|things|everything|life|the weather))\b/,
  /\b(?:how|did you|have you|enjoy|spend|rest|plans for)\b.{0,60}\b(?:your (?:day|week|morning|afternoon|evening)|weekend|holidays?|vacation|journey|commute|coffee|lunch|breakfast|weather)\b/,
  /\b(?:can|could|do|are|would) (?:you|we|everyone|folks)\b.{0,32}\b(?:hear|see|read)\b.{0,30}\b(?:us|me|screen|slides?|presentation|clearly|echo|alright|okay|everyone)\b/,
  /\b(?:audio|sound|mic(?:rophone)?|picture|camera|video|screen|connection|font|volume|we|i)\b.{0,18}\b(?:coming through|loud and clear|working (?:now|okay|for you)|clear (?:on|at)|okay (?:on|at)|big enough|large enough)\b/,
  /\b(?:my|your|our|the) (?:audio|sound|mic(?:rophone)?|picture|camera|video|connection)\b.{0,18}\b(?:cut(?:s|ting)? out|breaking up|keeps? dropping|freez(?:es|ing)|frozen|lagging)\b/,
  /\b(?:share[ds]? my screen|turn (?:up|down|your|the) (?:mic|sound|volume)|trouble (?:connecting|joining|hearing)|(?:how|what) (?:should|can|would) (?:i|we|you) (?:like (?:me|us) to )?(?:call|address) you)\b/,
  /\b(?:can we|could we|shall we|ready (?:to|for)|mind if we|let's|okay to)\b.{0,32}\b(?:start(?:ed|ing)?|begin|continue|proceed|move on|next (?:part|question|section)|wrap up|finish)\b/,
  /\b(?:good time to|still have time|have time for|(?:like|need|want) (?:a |one )?(?:quick |short )?(?:break|minute|moment)|(?:me|us) to repeat|questions? for (?:me|us)|ask (?:me|us) before)\b/,
];

const past = [
  /\b(?:how|why|when|where|that|which) you (?:\w+ly )?[a-z]{3,}ed\b/,
  /\b(?:your (?:move|transition|path|switch|journey|entry) (?:from|into|to|towards)|(?:changed|switched|changing|switching) careers)\b/,
  /\b(?:did you|have you|you've|you (?:used|built|worked|implemented|encountered|shipped|described|mentioned|said|made|trained|fixed|chose|designed|learned|led|helped|achieved)|were you|you were|did your (?:team|company))\b/,
  /\b(?:a time (?:when |that )?you|a situation (?:where|when) you|an example of (?:how|when) you|in (?:my|your) (?:case|experience))\b/,
];
const background = [
  /\b(?:my|your) (?:saved|fitted|trained|exported|deployed|serialized|serialised) (?:model|feature|vectori[sz]er|checkpoint|artifact|pipeline|classifier|data|encoder|code|system|parameters?|weights?)\b/,
  /\b(?:how (?:much|many (?:months|years) of) (?:[\w-]+ ){0,3}experience (?:do|did|would|have) you|how long (?:did you|have you|were you)|what (?:kind of |prior )?experience (?:do|did|have) you)\b/,
  /\b(?:your (?:ideal|preferred|dream) (?:job|company|team|work(?:ing)? (?:style|environment))|(?:language|tool|framework|stack)s? (?:are you (?:most )?comfortable|do you prefer)|how many years (?:of )?.{0,35}experience)\b/,
  /\b(?:your|my) (?:[\w-]+ ){0,3}(?:cv|resume|background|portfolio|experience|projects?|team|manager|boss|colleagues?|coworkers?|career|position|role|work|employer|job|company|degree|education|qualifications|skills?|strengths?|weakness(?:es)?|contribution|accomplishments?|achievements?|goals?|responsibilities|approach)\b/,
  /\b(?:your (?:past|current|last|recent|previous|latest|proudest|biggest|greatest)|you (?:just |previously )?mentioned|tell (?:me|us) about yourself|describe yourself|you (?:just )?described|you (?:proud|most proud) of)\b/,
  /\b(?:your|my) (?:own )?(?:model|system|process|pipeline|codebase|service|solution|app|implementation|experiment|design|architecture|dataset|classifier|method)\b/,
];
const career = [
  /\b(?:your availability|notice period|compensation|salary|pay range|notice (?:do|would|must)|(?:free|able|available|ready) to (?:start|join)|when (?:could|would|can) you (?:start|join)|relocate|visa sponsorship)\b/,
  /\b(?:what (?:drew|brought|attracted|led|motivates?|interests?|excites?|inspired) you|(?:interested in|apply for|applying for|interviewing for|are you looking for|looking to|want to (?:work|join)|grow into|career change)|why (?:should we (?:hire|pick|choose|select) you|do you want this (?:position|job|role)|are you (?:leaving|moving))|a good fit|hire you)\b/,
  /\b(?:what do you (?:do for (?:work|a living)|like|enjoy|prefer|bring|want)|where do you see yourself|do you prefer|are you (?:familiar|comfortable|willing|open to|hoping)|(?:stay|keep you) motivated|brings? out (?:the |your )?best|say (?:about (?:you|working with)|you do)|would you like to (?:work|grow|become))\b/,
  /\b(?:how (?:do|would|can) you|describe|walk (?:me|us)|tell (?:me|us)|give (?:us|me) an example)\b.{0,100}\b(?:deadlines?|feedback|stakeholders?|disagreements?|co-?workers?|colleagues?|teammates?|conflicts?|collaborate|multitask|stress|pressure|criticism|prioriti[zs]e|leadership)\b/,
];
const code = [
  /\b(?:solve (?:this|the|a|these|an) (?:coding |programming )?(?:problem|challenge|exercise|puzzle)|write (?:one|it|an? (?:\w+ ){0,2}implementation)|(?:in|using) (?:python|javascript|java|typescript|rust|sql) (?:write|implement|solve|build|code))\b/,
  /\b(?:write|implement|code|debug|fix|solve|optimi[sz]e|complete|refactor|show|produce|create|build)\b.{0,75}\b(?:algorithm|script|code|solution|query|function|method|program|class|bug|loop|routine|expression|snippet|generator|interface|unit test|api|sql)\b/,
  /\b(?:implement|refactor|pseudocode|leetcode|given an? (?:\w+ )?(?:array|list|string|matrix|graph|tree))\b/,
];
// A skill mentioned in a work history question is different from a request
// to explain a mechanism or solve a technical problem using that experience.
const reasoning = [
  // Recognizers can flatten two sentences into a single clause. A later
  // technical request still overrides the initial question about experience.
  /\b(?:have you|did you|your (?:work|experience|project|background)|you (?:built|mentioned|used))\b.{1,160}\b(?:explain|calculate|write|implement|derive|show how|give the|compare|debug|what is|why does|how does)\b/,
  /\b(?:architecture|api|database|software|schema|models?|code|services?|systems?|applications?|pipeline|app|algorithm|codebase|infrastructure)\b.{0,36}\byou (?:designed|created|developed|wrote|implemented|built|optimized|maintained)\b/,
  /\byour approach to (?!teamwork|communication|leadership|feedback|conflicts?|mentoring|deadlines?)\w+/,
  /\b(?:high availability|load balancing|training data|error handling|race condition|message queue|cache invalidation)\b/,
  /\b(?:conflicts?|resolve)\b.{0,60}\b(?:branches|branch|version control|git|rebas\w+|merg\w+|commits?|dependencies|versions?)\b/,
  /\b(?:rebas\w+|commits?|git|dependency|version|schema|locking|concurrency)\b.{0,45}\bconflicts?\b/,
  /\b(?:how|why) (?:did you|have you|do you|would you|you)\s+(?:\w+ly )?(?:use|integrate|apply|build|debug|improve|reduce|assess|compare|select|choose|secure|monitor|automate|make|test)\b/,
  // Retrospective prompts often ask for a method with a past-tense verb.
  // A plain list of tools used on a job is still just work history.
  /\b(?:how|why|where) (?:you|your team) (?:\w+ly )?(?:prevented|detected|diagnosed|debugged|implemented|built|designed|trained|tuned|scaled|deployed|migrated|validated|optimized|optimised|monitored|measured|evaluated|computed|calculated|automated|configured|integrated|secured|tested|reduced|isolated)\b/,
  /\b(?:how|why|explain|handle|avoid|address|solve)\b.{0,100}\b(?:data leakage|label leakage|data drift|distribution shift|feature engineering|class imbalance|gradient descent)\b/,
  /\b(?:calculate|compute|derive|prove|debug|design|diagnose|troubleshoot|optimi[sz]e|estimate|measure|benchmark|tune|validate|scale|deploy|evaluate|prevent|detect|investigate|configure|reproduce|migrate|architect|split)\b/,
  /\b(?:equations?|formulas?|complexity|runtime|trade[- ]?offs?|limitations?|time complexity|algorithms?|data structures?|architecture|deployment|pipeline|thresholds?|latency|inference|loss function|metrics?|error rates?|implementation|bottleneck|root cause|consistency|applied consistently)\b/,
  /\b(?:how (?:does|do (?!you )|is (?!everything|it going|your (?:day|week|morning|afternoon|evening)|the weather)|many (?!years)|can|should)|what (?:does|caused|is the difference)|what's the difference|explain (?:how|why|when|what|the)|compare|contrast|define|differentiate|versus)\b/,
  /\b(?:what|which)\b.{0,60}\b(?:replaced|superseded|powered|introduced|removed|deprecated|equivalent|default)\b/,
  /\b(?:merge conflicts?|resolve conflicts? in|feedback loops?|stress test|memory pressure|time limit|load test|training loss|model drift|invalid input)\b/,
  /(?:\b(?:and|then|also|now|but)|[.!?])\s+(?:why|how (?:is|does|would)|(?:could|can) you (?:explain|show|design)|explain|describe how|show|solve|write)\b/,
  /\b(?:how|why|when|explain|walk|show)\b.{0,95}\b(?:train(?:ed|ing)?|model|dataset|classifier|predict(?:ion)?|normaliz\w*|schema|queries|loss|cache|memory|database|annotation|scaling|overfit\w*|indices|index|sql|distributed|testing|reliability|logs|concurren\w*|throughput|storage|performance)\b/,
  /\b(?:design|work|solution|project|feature|process|job|release|environment) (?:that |which )?you (?:worked on|designed|built)\b.{0,80}\b(?:how|why|what would)\b/,
  /\b(?:if|suppose|assuming|imagine|given)\b.{0,90}\d|[{}=<>]|(?:\w+\.)+\w+\(/,
];
const substantive = /\b(?:explain|design|implement|define|calculate|debug|describe|compare|derive|solve|write|what is|which|what does|how (?:does|can|would|should)|introduce yourself|tell (?:me|us) about)\b/;
const followUp = /^(?:why|how so|what about .{0,45}|can you elaborate|(?:can|could) you (?:go deeper|be more specific|give .{0,26}example)|tell me more|go on|anything else|and (?:then|if|under).{0,60}|is that .{0,16}true|what happened next|how would you (?:do|approach) (?:it|that).{0,20})[?!. ]*$/;

export function intentOf(raw: string): Intent {
  const text = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/résumé/g, "resume")
    .replace(/\b(how|what|where|who|there)s\b/g, "$1's").replace(/\s+/g, " ").trim().replace(/[.?!]+$/, "");
  if (!text) return "uncertain";
  if (/^(?:(?:okay|so|well|fine|and|but|then)[, ]+)*(?:what (?:exactly )?(?:did|do) you mean(?: by (?:it|that|this))?|can you say more|how come|could you clarify|what was that)$/.test(text)) return "uncertain";
  const intro = matches(text, introduction) && !/\b(?:experience|background) (?:in|with|using|of|on|at)\b/.test(text);
  const coding = matches(text, code);
  const project = matches(text, background);
  const personal = intro || matches(text, past) || project;
  const professional = matches(text, career);
  const social = matches(text, conversation);
  const task = coding || matches(text, reasoning);
  // Ignore pleasantries that precede a separate, substantive question.
  if (social && !intro && !task && !substantive.test(text) && !project) return "greeting";
  if (followUp.test(text) && !personal) return "uncertain";
  const hypothetical = /\b(?:if|suppose|imagine|assuming|say)\s+your (?:team|company|model|system|service|database)\b/.test(text);
  if (task) {
    if (personal && !hypothetical) return "mixed";
    return coding ? "coding" : "technical";
  }
  if (intro) return "introduction";
  if (personal || professional) return "personal";
  // Unknowns and technical questions both take the stronger model. Do not
  // infer a need for the candidate's private background from missing details.
  return /\b(?:what|where|when|which|why|how|who|is|does|can|explain|describe|compare|give|show|find|return|name|list|summarize|define)\b/.test(text)
    ? "technical" : "uncertain";
}
