// What a machine runs to say how busy it is, on macOS or Linux: `key=value` lines (`readings.ts` reads them). After
// Herdr's `pilot-machines`: top's second sample, and memory as Activity Monitor's "Memory Used".

export const MACHINE_SCRIPT = `case $(uname -s) in
Darwin)
  echo "host=$(scutil --get ComputerName 2>/dev/null || hostname -s)"
  echo "ncpu=$(sysctl -n hw.ncpu)"
  echo "memtotal=$(sysctl -n hw.memsize)"
  vm_stat | awk -F: '/page size of/{match($0,/[0-9]+/);ps=substr($0,RSTART,RLENGTH)} /^Anonymous pages/{a=$2+0} /^Pages purgeable/{p=$2+0} /^Pages wired down/{w=$2+0} /occupied by compressor/{c=$2+0} END{printf "memused=%.0f\\n",(a-p+w+c)*ps}'
  sysctl -n vm.loadavg | awk '{print "load="$2" "$3" "$4}'
  echo "up=$(( $(date +%s) - $(sysctl -n kern.boottime | awk -F'[ ,]+' '{print $4}') ))"
  top -l 2 -n 0 -s 1 | awk '/CPU usage/{i=$7} END{sub("%","",i); print "cpu="100-i}'
  ;;
Linux)
  echo "host=$(hostname)"
  echo "ncpu=$(nproc)"
  awk '/^MemTotal/{t=$2} /^MemAvailable/{a=$2} END{printf "memtotal=%.0f\\nmemused=%.0f\\n",t*1024,(t-a)*1024}' /proc/meminfo
  awk '{print "load="$1" "$2" "$3}' /proc/loadavg
  awk '{printf "up=%d\\n",$1}' /proc/uptime
  a=$(head -1 /proc/stat); sleep 1; b=$(head -1 /proc/stat)
  echo "$a $b" | awk '{for(i=2;i<=11;i++){t1+=$i;t2+=$(i+11)} i1=$5+$6; i2=$16+$17; d=t2-t1; printf "cpu=%.1f\\n", (d>0?100*(1-(i2-i1)/d):0)}'
  ;;
esac
`;
