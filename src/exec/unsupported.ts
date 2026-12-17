import { stop } from './natives.ts';

// Features that the interpreter does not have. The program runs until it first uses one, and then the run ends with a
// message that names it and the call, instead of a failure deep inside the libraries.

stop(
  [
    'System.Threading.Thread::.ctor',
    'System.Threading.Thread::Start',
    'System.Threading.Thread::UnsafeStart',
    'System.Threading.ThreadPool::QueueUserWorkItem',
    'System.Threading.ThreadPool::UnsafeQueueUserWorkItem',
    'System.Threading.ThreadPool::RegisterWaitForSingleObject',
    'System.Threading.Timer::.ctor',
    'System.Threading.Tasks.Parallel::For',
    'System.Threading.Tasks.Parallel::ForEach',
    'System.Threading.Tasks.Parallel::Invoke',
    'System.Linq.ParallelEnumerable::AsParallel',
  ],
  'Threads are not supported',
);

stop(
  [
    'System.Threading.Tasks.Task::Run',
    'System.Threading.Tasks.Task::Start',
    'System.Threading.Tasks.Task::Delay',
    'System.Threading.Tasks.Task::Yield',
    'System.Threading.Tasks.TaskFactory::StartNew',
    'System.Threading.Tasks.TaskFactory`1::StartNew',
    // The state machine of an `async` method starts here.
    'System.Runtime.CompilerServices.AsyncTaskMethodBuilder::Start',
    'System.Runtime.CompilerServices.AsyncTaskMethodBuilder`1::Start',
    'System.Runtime.CompilerServices.AsyncValueTaskMethodBuilder::Start',
    'System.Runtime.CompilerServices.AsyncValueTaskMethodBuilder`1::Start',
    'System.Runtime.CompilerServices.AsyncVoidMethodBuilder::Start',
  ],
  'Tasks and async methods are not supported',
);

stop(
  [
    'System.RuntimeType::GetMethodCandidates',
    'System.RuntimeType::GetConstructorCandidates',
    'System.RuntimeType::GetPropertyCandidates',
    'System.RuntimeType::GetFieldCandidates',
    'System.RuntimeType::GetEventCandidates',
    'System.RuntimeType::GetNestedTypeCandidates',
    'System.Reflection.Assembly::GetExecutingAssembly',
    'System.Reflection.Assembly::GetCallingAssembly',
    'System.Reflection.Assembly::GetEntryAssembly',
    'System.Reflection.Assembly::Load',
    'System.Reflection.Assembly::LoadFrom',
    'System.Reflection.Emit.DynamicMethod::.ctor',
  ],
  'Reflection over members is not supported',
);
