        const input=document.getElementById("kggTherapyCockpitImportInput");
        const value=input&&input.value||"";
        if(isFormatB(value)){
          event.preventDefault();
          event.stopImmediatePropagation();
          api.importCodeAsync(value).then(()=>{
            const modal=document.getElementById("kggTherapyCockpitImportModal");
            if(modal)modal.hidden=true;
            if(input)input.value="";
          }).catch(err=>{
            const toast=document.getElementById("kggTherapyCockpitToast");
            if(toast){toast.textContent="Link nicht geladen: "+(err.code||"invalid_format");toast.classList.add("show");}
          });
        }
        return;
      }
      const target=event.target&&event.target.closest?event.target.closest('[data-tc-action="finish"]'):null;
      if(!target)return;
      const slotIndex=Number(target.getAttribute("data-tc-slot"));
      const slot=api.getSlot(slotIndex);
      if(canFinishAsFormatB(slot)){
        event.preventDefault();
        event.stopImmediatePropagation();
        finishFormatBSlotFromUi(slotIndex).then(done=>{
          if(!done){
            const toast=document.getElementById("kggTherapyCockpitToast");
            if(toast){toast.textContent="Format-B-Link konnte nicht erstellt werden. Katalog/Übungsidentität prüfen; es wurde kein Link erzeugt.";toast.classList.add("show");}
          }
        }).catch(err=>{
          console.error(err);
          const toast=document.getElementById("kggTherapyCockpitToast");
          if(toast){toast.textContent="Format-B-Link fehlgeschlagen. Es wurde kein Legacy-Link erzeugt.";toast.classList.add("show");}
        });
      }
    },true);

    if(document.readyState==="loading"){
      document.addEventListener("DOMContentLoaded",restoreFormatBOnBoot,{once:true});
    }else{
      restoreFormatBOnBoot();
    }
  }
})();
</script>
<!-- KGG PATCH END kgg-v145-cockpit-format-b -->
